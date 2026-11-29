//! 命令层胶水:把 store + parser + matcher + llm 接成核心闭环
//! (录音/文字 → 解析 → 绑定 → 确认 → 落库)。纯逻辑部分(名单加载、
//! 事件卡组装)抽出可单测;真正调 LLM / 锁 Db 的是 `#[tauri::command]`。

use crate::matcher::{
    match_person, AliasEntry, MatchOutcome, PickCandidate, PickReason, RosterEntry,
};
use crate::parser::ParsedTodo;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use tauri::Manager;

/// 名单快照:当前班 + 其他班(供 matcher)。
pub struct RosterSnapshot {
    pub current: Vec<RosterEntry>,
    pub others: Vec<RosterEntry>,
}

/// 近 7 天事件计数子查询(选择器提示用)。
const RECENT: &str = "(SELECT COUNT(*) FROM events e WHERE e.student_id = s.id \
     AND e.occurred_at >= date('now','-7 day','localtime'))";

pub fn load_roster(conn: &Connection, class_id: Option<i64>) -> rusqlite::Result<RosterSnapshot> {
    // 别名一次查全,按 student_id 分组(current/others 两个分支共用)。
    let mut alias_map: HashMap<i64, Vec<AliasEntry>> = HashMap::new();
    {
        let mut stmt = conn.prepare("SELECT student_id, alias, kind FROM aliases")?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })?;
        for row in rows {
            let (sid, alias, kind) = row?;
            alias_map
                .entry(sid)
                .or_default()
                .push(AliasEntry { alias, kind });
        }
    }

    let Some(cid) = class_id else {
        // 方式 B(无班级):没有「当前班」所以 current 空;但 others 不再空——
        // 装入全库学生(每个属于 ≥1 个未归档班级的学生,查询无 NOT IN 过滤、
        // 无 ?1 参数),让 match_person 对空 current + 全量 others 匹配时,
        // 已有学生会命中 others → 走跨班选择器 Picker(OtherClass)「在XX班
        // 找到,请确认」,而不是被当全新候选。current 仍空 → 绝不会
        // AutoBind,安全不变量与选了班时一致。孤儿学生(不属于任何班)因
        // RosterEntry 需要代表 class_id,仍不出现,与现状一致、可接受。
        let mut stmt = conn.prepare(&format!(
            "SELECT s.id, s.name, s.pinyin, MIN(sc.class_id), group_concat(c.name), {RECENT}
             FROM students s
             JOIN student_classes sc ON sc.student_id = s.id
             JOIN classes c ON c.id = sc.class_id AND c.archived = 0
             GROUP BY s.id, s.name, s.pinyin"
        ))?;
        let rows = stmt.query_map([], |r| {
            Ok(RosterEntry {
                student_id: r.get(0)?,
                name: r.get(1)?,
                pinyin: r.get(2)?,
                class_id: r.get(3)?,
                class_name: r.get(4)?,
                aliases: Vec::new(),
                recent_record_count: r.get(5)?,
            })
        })?;
        let mut others = Vec::new();
        for e in rows {
            let mut e = e?;
            e.aliases = alias_map.get(&e.student_id).cloned().unwrap_or_default();
            others.push(e);
        }
        return Ok(RosterSnapshot {
            current: Vec::new(),
            others,
        });
    };

    let fetch = |sql: &str| -> rusqlite::Result<Vec<RosterEntry>> {
        let mut stmt = conn.prepare(sql)?;
        let rows = stmt.query_map([cid], |r| {
            Ok(RosterEntry {
                student_id: r.get(0)?,
                name: r.get(1)?,
                pinyin: r.get(2)?,
                class_id: r.get(3)?,
                class_name: r.get(4)?,
                aliases: Vec::new(),
                recent_record_count: r.get(5)?,
            })
        })?;
        let mut out = Vec::new();
        for e in rows {
            let mut e = e?;
            e.aliases = alias_map.get(&e.student_id).cloned().unwrap_or_default();
            out.push(e);
        }
        Ok(out)
    };

    // 当前班成员:student_classes 里 class_id = 当前班 的学生。
    let current = fetch(&format!(
        "SELECT s.id, s.name, s.pinyin, sc.class_id, c.name, {RECENT}
         FROM students s
         JOIN student_classes sc ON sc.student_id = s.id
         JOIN classes c ON c.id = sc.class_id
         WHERE sc.class_id = ?1"
    ))?;
    // 其它班学生:不属于当前班的成员(按学生去重),class_id 取代表班(MIN)、
    // class_name 取其所属未归档班级的合并标签(group_concat,仅供选择器提示)。
    let others = fetch(&format!(
        "SELECT s.id, s.name, s.pinyin, MIN(sc.class_id), group_concat(c.name), {RECENT}
         FROM students s
         JOIN student_classes sc ON sc.student_id = s.id
         JOIN classes c ON c.id = sc.class_id AND c.archived = 0
         WHERE s.id NOT IN (SELECT student_id FROM student_classes WHERE class_id = ?1)
         GROUP BY s.id, s.name, s.pinyin"
    ))?;
    Ok(RosterSnapshot { current, others })
}

/// 一张事件卡的绑定态(前端 switch `kind` 渲染:已绑定 / 选择器 / 候选)。
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CardBinding {
    Bound { student_id: i64, student_name: String },
    Picker { reason: PickReason, candidates: Vec<PickCandidate> },
    Candidate { name: String },
}

/// 确认态里的一张事件卡(解析结果 + matcher 绑定态)。
#[derive(Debug, Clone, Serialize)]
pub struct EventCard {
    pub person_ref: String,
    pub summary: String,
    pub tags: Vec<String>,
    pub severity: String,
    pub sentiment: String,
    pub occurred_at: String,
    pub todo: Option<ParsedTodo>,
    pub parent_feedback: bool,
    pub binding: CardBinding,
}

/// 一次解析会话(前端确认态渲染的全部数据)。`parse_ok=false` 表示解析失败、
/// 原文已转待整理,前端提示「已存待整理,可稍后重来」。
#[derive(Debug, Clone, Serialize)]
pub struct ParseSession {
    pub record_id: i64,
    pub class_id: Option<i64>,
    pub raw_text: String,
    pub parse_ok: bool,
    pub cards: Vec<EventCard>,
    pub unknown_persons: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct ParseArgs {
    pub raw_text: String,
    pub source: String,
    pub class_id: Option<i64>,
    pub asr_engine: String,
}

/// 名单 → prompt 名单行(姓名 + 别名),供 build_system_prompt。
fn roster_display_names(entries: &[RosterEntry]) -> Vec<String> {
    entries
        .iter()
        .map(|e| {
            if e.aliases.is_empty() {
                e.name.clone()
            } else {
                let al: Vec<&str> = e.aliases.iter().map(|a| a.alias.as_str()).collect();
                format!("{}({})", e.name, al.join("/"))
            }
        })
        .collect()
}

/// 把 parser 输出 + 名单快照映射成事件卡(纯函数,可测)。剥出家长称呼的事件
/// 自动补「家长沟通」主题标签(受控词表,对应 matcher 步骤 0;好坏由 sentiment 表达)。
pub fn build_event_cards(parsed: &crate::parser::ParseOutput, snap: &RosterSnapshot) -> Vec<EventCard> {
    parsed
        .events
        .iter()
        .map(|ev| {
            let res = match_person(&ev.person_ref, &snap.current, &snap.others);
            let binding = match res.outcome {
                MatchOutcome::AutoBind { student_id } => {
                    let name = snap
                        .current
                        .iter()
                        .chain(snap.others.iter())
                        .find(|e| e.student_id == student_id)
                        .map(|e| e.name.clone())
                        .unwrap_or_default();
                    CardBinding::Bound { student_id, student_name: name }
                }
                MatchOutcome::Picker { reason, candidates } => CardBinding::Picker { reason, candidates },
                MatchOutcome::NewCandidate { name } => CardBinding::Candidate { name },
            };
            let mut tags = ev.tags.clone();
            if res.parent_feedback && !tags.iter().any(|t| t == "家长沟通") {
                tags.push("家长沟通".to_string());
            }
            EventCard {
                person_ref: ev.person_ref.clone(),
                summary: ev.summary.clone(),
                tags,
                severity: ev.severity.clone(),
                sentiment: ev.sentiment.clone(),
                occurred_at: ev.occurred_at.clone(),
                todo: ev.todo.clone(),
                parent_feedback: res.parent_feedback,
                binding,
            }
        })
        .collect()
}

/// 对一条既有 raw_record 跑解析并组 ParseSession(parse_transcript 与
/// reparse_record 共用)。失败把记录转 inbox 并返回 parse_ok=false。锁纪律:
/// 所有 Db 访问在短临界区内完成,LLM `.await` 期间不持锁。
async fn parse_existing(
    app: &tauri::AppHandle,
    record_id: i64,
    raw_text: String,
    class_id: Option<i64>,
) -> Result<ParseSession, String> {
    let cfg = app.state::<crate::AppState>().config.read().unwrap().clone();
    let (today, roster, roster_names) = {
        let db = app.state::<crate::store::Db>();
        let conn = db.0.lock().unwrap();
        let today: String = conn
            .query_row("SELECT date('now','localtime')", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        let roster = load_roster(&conn, class_id).map_err(|e| e.to_string())?;
        let names = roster_display_names(&roster.current);
        (today, roster, names)
    };
    let provider = cfg.llm.provider.clone();
    let client = crate::llm::LlmClient::new(
        crate::llm::resolve_base_url(&provider, &cfg.llm.base_url_custom),
        cfg.secret(&crate::llm::key_name(&provider)),
        cfg.llm.model_per_provider.get(&provider).cloned().unwrap_or_default(),
    );
    let params = cfg.llm.params_for(&provider);
    let template_body = cfg
        .llm
        .templates
        .iter()
        .find(|t| t.id == cfg.llm.active_template_id)
        .map(|t| t.body.clone())
        .unwrap_or_default();
    let system = crate::parser::build_system_prompt(&template_body, &roster_names, &today);

    match crate::parser::run_parse(&client, &params, &system, &raw_text, &today).await {
        Ok(parsed) => Ok(ParseSession {
            record_id,
            class_id,
            raw_text,
            parse_ok: true,
            cards: build_event_cards(&parsed, &roster),
            unknown_persons: parsed.unknown_persons,
        }),
        Err(fail) => {
            let db = app.state::<crate::store::Db>();
            let conn = db.0.lock().unwrap();
            let _ = crate::store::records::set_record_status(&conn, record_id, crate::store::REC_INBOX);
            log::warn!("[classmemo] 解析失败(已转待整理 record={record_id}): {}", fail.last_error);
            Ok(ParseSession { record_id, class_id, raw_text, parse_ok: false, cards: Vec::new(), unknown_persons: Vec::new() })
        }
    }
}

/// 热词 LLM 兜底纠错:识别引擎原生不支持热词(或用户强制开启)时,把最终
/// 识别文本连同当前启用的热词表交给用户配置的 LLM 做一次"只修正热词同音
/// 错误"的兜底修正,由 [`crate::hotwords::should_correct_hotwords`] 判断
/// 是否要走这一步。最佳努力:任何环节(未配置 LLM、网络失败、超时、响应
/// 异常)都直接回落原文,绝不因为这一步兜底而阻塞或丢失已识别的文本。
///
/// 只对语音识别产出的原文生效(`source == "voice"`);手动输入的文本不经过
/// 这一步,避免把用户自己敲的字也悄悄改掉。运行在 Tauri 异步命令的
/// tokio 任务上,不占用采集/识别所在的音频线程(`recorder.rs`/`session.rs`)。
async fn maybe_correct_hotwords(cfg: &crate::config::AppConfig, source: &str, asr_engine: &str, raw_text: String) -> String {
    if source != "voice" {
        return raw_text;
    }
    let hotwords = crate::hotwords::collect_enabled_words(&cfg.hotword_groups);
    let provider = cfg.llm.provider.clone();
    let llm_configured = crate::llm::is_llm_configured(
        &provider,
        cfg.llm.model_per_provider.get(&provider).map(String::as_str).unwrap_or(""),
        cfg.secret(&crate::llm::key_name(&provider)).as_deref(),
    );
    let should_correct = crate::hotwords::should_correct_hotwords(
        &cfg.asr_common.hotword_llm_mode,
        crate::hotwords::engine_supports_hotwords(asr_engine),
        !hotwords.is_empty(),
        llm_configured,
    );
    if !should_correct {
        return raw_text;
    }
    let client = crate::llm::LlmClient::new(
        crate::llm::resolve_base_url(&provider, &cfg.llm.base_url_custom),
        cfg.secret(&crate::llm::key_name(&provider)),
        cfg.llm.model_per_provider.get(&provider).cloned().unwrap_or_default(),
    );
    let params = cfg.llm.params_for(&provider);
    crate::llm::correct_hotwords(&client, &params, &hotwords, &raw_text).await
}

/// 解析入口:原文先经 [`maybe_correct_hotwords`] 兜底纠错、再落库(pending)
/// → 走 `parse_existing` 组 prompt(active 模板 + 名单 + 今天)→
/// run_parse(重试1次)。解析成功返回带事件卡的 session;失败把 raw_record
/// 转待整理并返回 `parse_ok=false`(不 Err——原文已安全落库,前端据此提示)。
#[tauri::command]
pub async fn parse_transcript(
    app: tauri::AppHandle,
    args: ParseArgs,
) -> Result<ParseSession, String> {
    let cfg = app.state::<crate::AppState>().config.read().unwrap().clone();
    let raw_text = maybe_correct_hotwords(&cfg, &args.source, &args.asr_engine, args.raw_text).await;
    let record_id = {
        let db = app.state::<crate::store::Db>();
        let conn = db.0.lock().unwrap();
        crate::store::records::insert_raw_record(
            &conn,
            args.class_id,
            &args.source,
            &raw_text,
            None,
            &args.asr_engine,
            crate::store::REC_PENDING,
        )
        .map_err(|e| e.to_string())?
    };
    let session = parse_existing(&app, record_id, raw_text, args.class_id).await?;
    log::info!(
        "[classmemo] parse_transcript 完成(record={} 事件数={} parse_ok={})",
        session.record_id,
        session.cards.len(),
        session.parse_ok
    );
    Ok(session)
}

/// 重新解析一条既有 inbox 记录(待整理页「重新解析」+ 面板复用)。先把状态
/// 复位为 pending,再走同一条解析管线;成功由前端接确认态,失败仍回 inbox。
#[tauri::command]
pub async fn reparse_record(app: tauri::AppHandle, record_id: i64) -> Result<ParseSession, String> {
    let (raw_text, class_id) = {
        let db = app.state::<crate::store::Db>();
        let conn = db.0.lock().unwrap();
        let rec = crate::store::records::get_raw_record(&conn, record_id)
            .map_err(|e| e.to_string())?
            .ok_or("记录不存在")?;
        crate::store::records::set_record_status(&conn, record_id, crate::store::REC_PENDING).ok();
        (rec.raw_text, rec.class_id)
    };
    let session = parse_existing(&app, record_id, raw_text, class_id).await?;
    log::info!(
        "[classmemo] reparse_record 完成(record={} 事件数={} parse_ok={})",
        session.record_id,
        session.cards.len(),
        session.parse_ok
    );
    Ok(session)
}

// ── 确认 / 切班 / 建学生建班 / 存待整理·取消 ──────────────────────────────

/// 确认页一条事件的待办(老师可编辑内容/截止日)。
#[derive(Debug, Clone, Deserialize)]
pub struct ConfirmTodo {
    pub content: String,
    pub due_at: Option<String>,
}

/// 确认页一张(可能已内联编辑过的)事件卡的最终形态。
#[derive(Debug, Clone, Deserialize)]
pub struct ConfirmEvent {
    /// 绑定到已有学生(自动绑定 / 选择器选定 / 关联已有)。
    pub student_id: Option<i64>,
    /// 未绑定但留档为候选(未命中的新面孔)。
    pub candidate_name: Option<String>,
    /// 「新建学生」延后到确认保存才真正建库(修误点/重新解析留孤儿学生):
    /// 非空时 `confirm()` 在本次确认的同一事务内建学生,拿新 id 作为本条事件的
    /// student_id(与 `student_id`/`candidate_name` 互斥)。
    pub new_student_name: Option<String>,
    pub summary: String,
    pub tags: Vec<String>,
    pub severity: String,
    pub sentiment: String,
    pub occurred_at: String,
    pub todo: Option<ConfirmTodo>,
    /// 老师选择「忽略」这条 → 不写任何事件/候选。
    pub skip: bool,
}

/// 一次确认的完整入参(前端持有可能已编辑过的事件列表,整体回传)。
#[derive(Debug, Clone, Deserialize)]
pub struct ConfirmPayload {
    pub record_id: i64,
    pub class_id: Option<i64>,
    pub events: Vec<ConfirmEvent>,
}

/// 切班重跑 matcher 的入参:保留的解析事件 + 目标班级。
#[derive(Debug, Deserialize)]
pub struct RematchArgs {
    pub events: Vec<crate::parser::ParsedEvent>,
    pub class_id: Option<i64>,
}

/// 建学生入参(picker「新建学生」+ 学生页手动添加共用:
/// 建全局学生 + 该班成员行)。
#[derive(Debug, Deserialize)]
pub struct NewStudentArgs {
    pub class_id: i64,
    pub name: String,
    pub note: Option<String>,
}

/// 事务化写入一次确认:逐条写事件(+可选待办),`new_student_name` 非空的
/// 在本事务内建学生(修误点/重新解析留孤儿学生——新建学生延后到确认保存才
/// 真正建库,与事件写入原子),未绑定且非 skip 的写 candidates 表(pending),
/// 最后把 raw_record 转 confirmed。任一步失败(含「未选班级不能新建学生」)
/// 整体回滚——事务未 commit 时 `rusqlite::Transaction` 的 `Drop` 会自动
/// ROLLBACK,`?`/`return Err` 提前退出都安全。
pub fn confirm(conn: &mut rusqlite::Connection, p: &ConfirmPayload) -> Result<(), String> {
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    for ev in &p.events {
        if ev.skip {
            continue;
        }
        // student_id 的三种来源互斥:直接绑定 / 本事务内新建 / 未绑定(候选)。
        let student_id = if let Some(name) = &ev.new_student_name {
            let Some(class_id) = p.class_id else {
                return Err("未选班级不能新建学生".to_string());
            };
            let name = name.trim();
            if name.is_empty() {
                // 与 create_student_core 一致:延后建库路径也拒绝空白姓名,
                // 避免静默产出空名学生污染名单(事务内 Err → 整体回滚)。
                return Err("学生姓名不能为空".to_string());
            }
            Some(
                crate::store::students::create_student(&tx, class_id, name, "")
                    .map_err(|e| e.to_string())?,
            )
        } else {
            ev.student_id
        };
        let eid = crate::store::records::insert_event(
            &tx,
            &crate::store::records::NewEvent {
                record_id: p.record_id,
                student_id,
                candidate_name: ev.candidate_name.clone(),
                summary: ev.summary.clone(),
                tags: ev.tags.clone(),
                severity: ev.severity.clone(),
                sentiment: ev.sentiment.clone(),
                occurred_at: ev.occurred_at.clone(),
            },
        )
        .map_err(|e| e.to_string())?;
        // 内容空白的待办不落库(前端「+ 加待办」建了空壳又没填时的兜底)。
        if let Some(t) = &ev.todo {
            if !t.content.trim().is_empty() {
                crate::store::records::insert_todo(
                    &tx,
                    &crate::store::records::NewTodo {
                        student_id,
                        event_id: Some(eid),
                        content: t.content.trim().to_string(),
                        due_at: t.due_at.clone(),
                    },
                )
                .map_err(|e| e.to_string())?;
            }
        }
        if student_id.is_none() {
            if let Some(name) = &ev.candidate_name {
                crate::store::records::insert_candidate(&tx, name, p.class_id, p.record_id)
                    .map_err(|e| e.to_string())?;
            }
        }
    }
    crate::store::records::set_record_status(&tx, p.record_id, crate::store::REC_CONFIRMED)
        .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

/// 切班重跑 matcher(即「切班只重跑 matcher 不重调 LLM」):用前端当前(可能
/// 已内联编辑过的)解析事件 + 新班级名单重算绑定态,不再触碰 LLM。
pub fn rematch(
    conn: &Connection,
    events: Vec<crate::parser::ParsedEvent>,
    class_id: Option<i64>,
) -> rusqlite::Result<Vec<EventCard>> {
    let roster = load_roster(conn, class_id)?;
    let parsed = crate::parser::ParseOutput { events, unknown_persons: Vec::new() };
    Ok(build_event_cards(&parsed, &roster))
}

/// 存待整理(底栏操作):无论来源都转 inbox。
pub fn park(conn: &Connection, record_id: i64) -> rusqlite::Result<()> {
    crate::store::records::set_record_status(conn, record_id, crate::store::REC_INBOX)
}

/// 取消当前草稿(USER DECISION 2026-07-12):语音珍贵 → 存待整理可恢复;
/// 文字 → 丢弃。记录不存在时按丢弃兜底(UPDATE 无命中,幂等无副作用)。
/// 返回落库后的最终状态,便于前端提示与单测。
pub fn cancel(conn: &Connection, record_id: i64) -> rusqlite::Result<&'static str> {
    let status = match crate::store::records::get_raw_record(conn, record_id)? {
        Some(r) if r.source == crate::store::SOURCE_VOICE => crate::store::REC_INBOX,
        _ => crate::store::REC_DISCARDED,
    };
    crate::store::records::set_record_status(conn, record_id, status)?;
    Ok(status)
}

/// 丢弃(待整理页「丢弃」):无条件转 discarded——不同于 `cancel`,语音记录
/// 在这里也不会被留在 inbox(待整理页的丢弃是终态操作,不是"取消草稿")。
pub fn discard(conn: &Connection, record_id: i64) -> rusqlite::Result<()> {
    crate::store::records::set_record_status(conn, record_id, crate::store::REC_DISCARDED)
}

/// 建学生的可测核心:校验姓名(trim 非空)后建全局学生 + 该班成员行。
pub fn create_student_core(
    conn: &Connection,
    class_id: i64,
    name: &str,
    note: Option<&str>,
) -> Result<i64, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("学生姓名不能为空".into());
    }
    crate::store::students::create_student(conn, class_id, name, note.unwrap_or(""))
        .map_err(|e| e.to_string())
}

/// 建班级的可测核心:校验名称(trim 非空)后建班。
pub fn create_class_core(
    conn: &Connection,
    name: &str,
    note: Option<&str>,
) -> Result<i64, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("班级名称不能为空".into());
    }
    crate::store::classes::create_class(conn, name, note.unwrap_or(""))
        .map_err(|e| e.to_string())
}

/// 确认落库(确认页「保存」):事务写事件/待办/候选 + 记录转 confirmed。
#[tauri::command]
pub fn confirm_records(app: tauri::AppHandle, payload: ConfirmPayload) -> Result<(), String> {
    let db = app.state::<crate::store::Db>();
    let mut conn = db.0.lock().unwrap();
    let record_id = payload.record_id;
    let written = payload.events.iter().filter(|e| !e.skip).count();
    let new_students = payload
        .events
        .iter()
        .filter(|e| !e.skip && e.new_student_name.is_some())
        .count();
    confirm(&mut conn, &payload)?;
    log::info!(
        "[classmemo] confirm_records 完成(record={record_id} 写入事件数={written} 新建学生数={new_students})"
    );
    Ok(())
}

/// 切班重跑 matcher(不调 LLM),返回新一组事件卡供前端重渲染确认页。
#[tauri::command]
pub fn match_persons(app: tauri::AppHandle, args: RematchArgs) -> Result<Vec<EventCard>, String> {
    let db = app.state::<crate::store::Db>();
    let conn = db.0.lock().unwrap();
    rematch(&conn, args.events, args.class_id).map_err(|e| e.to_string())
}

/// 建学生(学生页手动添加 + 待整理页候选新建共用;确认页「新建学生」已
/// 改为延后到 `confirm()` 事务内建,不再经这条命令)。返回新 id 供前端回填绑定。
#[tauri::command]
pub fn create_student(app: tauri::AppHandle, args: NewStudentArgs) -> Result<i64, String> {
    let db = app.state::<crate::store::Db>();
    let conn = db.0.lock().unwrap();
    let class_id = args.class_id;
    let id = create_student_core(&conn, class_id, &args.name, args.note.as_deref())?;
    log::info!("[classmemo] create_student 完成(class={class_id} student={id})");
    Ok(id)
}

/// 建班级(方式B 确认页「新建班级」+ 班级管理共用)。返回新 id。
#[tauri::command]
pub fn create_class(
    app: tauri::AppHandle,
    name: String,
    note: Option<String>,
) -> Result<i64, String> {
    let db = app.state::<crate::store::Db>();
    let conn = db.0.lock().unwrap();
    create_class_core(&conn, &name, note.as_deref())
}

/// 存待整理(底栏操作)。
#[tauri::command]
pub fn park_record(app: tauri::AppHandle, record_id: i64) -> Result<(), String> {
    let db = app.state::<crate::store::Db>();
    let conn = db.0.lock().unwrap();
    park(&conn, record_id).map_err(|e| e.to_string())?;
    log::info!("[classmemo] park_record 完成(record={record_id})");
    Ok(())
}

/// 取消(面板「取消」):语音 → 待整理、文字 → 丢弃(USER DECISION 2026-07-12)。
#[tauri::command]
pub fn cancel_record(app: tauri::AppHandle, record_id: i64) -> Result<(), String> {
    let db = app.state::<crate::store::Db>();
    let conn = db.0.lock().unwrap();
    let status = cancel(&conn, record_id).map_err(|e| e.to_string())?;
    log::info!("[classmemo] cancel_record 完成(record={record_id} status={status})");
    Ok(())
}

/// 丢弃(待整理页「丢弃」):无条件转 discarded(修正:`cancel_record` 对语音
/// 会留在 inbox,无法真正丢弃一条待整理记录)。
#[tauri::command]
pub fn discard_record(app: tauri::AppHandle, record_id: i64) -> Result<(), String> {
    let db = app.state::<crate::store::Db>();
    let conn = db.0.lock().unwrap();
    discard(&conn, record_id).map_err(|e| e.to_string())?;
    log::info!("[classmemo] discard_record 完成(record={record_id})");
    Ok(())
}

/// 列出班级(面板班级切换器 + 班级管理共用)。include_archived 缺省 false。
#[tauri::command]
pub fn list_classes(
    app: tauri::AppHandle,
    include_archived: Option<bool>,
) -> Result<Vec<crate::store::Class>, String> {
    let db = app.state::<crate::store::Db>();
    let conn = db.0.lock().unwrap();
    crate::store::classes::list_classes(&conn, include_archived.unwrap_or(false))
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::AppConfig;
    use crate::parser::{ParseOutput, ParsedEvent, ParsedTodo};
    use crate::store::{aliases, classes, open_in_memory, records, students};

    // ── maybe_correct_hotwords(热词 LLM 兜底纠错的接线)───────────────────
    // 这里只覆盖不需要真正发网络请求的"跳过"分支(mode=off / 手动文本 /
    // 引擎原生支持热词 / 未配置 LLM);真正调用 LLM 成功/失败的行为已在
    // `llm::tests` 用 http 测试桩覆盖了 `correct_hotwords` 本身。

    #[tokio::test]
    async fn skips_manual_text_source_even_when_engine_lacks_hotwords() {
        let mut cfg = AppConfig::default();
        cfg.asr_common.hotword_llm_mode = "on".into();
        cfg.hotword_groups = crate::hotwords::seed_groups();
        let out = maybe_correct_hotwords(&cfg, "text", "sense_voice", "章浩来了".into()).await;
        assert_eq!(out, "章浩来了");
    }

    #[tokio::test]
    async fn skips_when_mode_is_off() {
        let mut cfg = AppConfig::default();
        cfg.asr_common.hotword_llm_mode = "off".into();
        cfg.hotword_groups = crate::hotwords::seed_groups();
        let out = maybe_correct_hotwords(&cfg, "voice", "sense_voice", "章浩来了".into()).await;
        assert_eq!(out, "章浩来了");
    }

    #[tokio::test]
    async fn skips_when_engine_already_supports_hotwords_in_auto_mode() {
        let mut cfg = AppConfig::default();
        cfg.asr_common.hotword_llm_mode = "auto".into();
        cfg.hotword_groups = crate::hotwords::seed_groups();
        // doubao 原生支持热词 → auto 模式不该再走 LLM 兜底。
        let out = maybe_correct_hotwords(&cfg, "voice", "doubao", "章浩来了".into()).await;
        assert_eq!(out, "章浩来了");
    }

    #[tokio::test]
    async fn skips_when_no_hotwords_configured() {
        let mut cfg = AppConfig::default();
        cfg.asr_common.hotword_llm_mode = "on".into();
        cfg.hotword_groups = Vec::new();
        let out = maybe_correct_hotwords(&cfg, "voice", "sense_voice", "章浩来了".into()).await;
        assert_eq!(out, "章浩来了");
    }

    #[tokio::test]
    async fn skips_when_llm_not_configured() {
        let mut cfg = AppConfig::default();
        cfg.asr_common.hotword_llm_mode = "on".into();
        cfg.hotword_groups = crate::hotwords::seed_groups();
        // 默认 LlmSettings 没有任何服务商的 Key/model,llm_configured=false。
        let out = maybe_correct_hotwords(&cfg, "voice", "sense_voice", "章浩来了".into()).await;
        assert_eq!(out, "章浩来了");
    }

    #[test]
    fn load_roster_splits_current_and_others_with_aliases_and_recent() {
        let conn = open_in_memory().unwrap();
        let c1 = classes::create_class(&conn, "三2班", "").unwrap();
        let c2 = classes::create_class(&conn, "三1班", "").unwrap();
        let s1 = students::create_student(&conn, c1, "张浩", "").unwrap();
        students::create_student(&conn, c2, "李鸣", "").unwrap();
        aliases::add_alias(&conn, s1, "小浩", crate::store::ALIAS_NICKNAME).unwrap();
        // 一条今天的事件 → recent_record_count = 1。
        let rid = records::insert_raw_record(&conn, Some(c1), "text", "r", None, "", "confirmed")
            .unwrap();
        records::insert_event(
            &conn,
            &records::NewEvent {
                record_id: rid,
                student_id: Some(s1),
                candidate_name: None,
                summary: "s".into(),
                tags: vec![],
                severity: "mid".into(),
                sentiment: "neutral".into(),
                occurred_at: "2999-01-01".into(),
            },
        )
        .unwrap();

        let snap = load_roster(&conn, Some(c1)).unwrap();
        assert_eq!(snap.current.len(), 1);
        assert_eq!(snap.current[0].name, "张浩");
        assert_eq!(snap.current[0].aliases.len(), 1);
        assert_eq!(snap.current[0].recent_record_count, 1);
        assert_eq!(snap.others.len(), 1);
        assert_eq!(snap.others[0].name, "李鸣");
    }

    #[test]
    fn load_roster_none_class_is_empty() {
        let conn = open_in_memory().unwrap();
        let snap = load_roster(&conn, None).unwrap();
        assert!(snap.current.is_empty() && snap.others.is_empty());
    }

    #[test]
    fn load_roster_none_class_puts_all_students_in_others() {
        // 未选班级(方式 B):current 仍空(没有「当前班」),但 others 要装下
        // 全库学生——已在别的班的学生(如三年二班的「王磊」)不该被当全新
        // 候选,而应命中 others → 走跨班选择器 Picker(OtherClass)。
        let conn = open_in_memory().unwrap();
        let c1 = classes::create_class(&conn, "三年二班", "").unwrap();
        let c2 = classes::create_class(&conn, "三年一班", "").unwrap();
        let s1 = students::create_student(&conn, c1, "王磊", "").unwrap();
        let s2 = students::create_student(&conn, c2, "李鸣", "").unwrap();

        let snap = load_roster(&conn, None).unwrap();
        assert!(snap.current.is_empty());
        assert_eq!(snap.others.len(), 2);
        assert!(snap.others.iter().any(|e| e.student_id == s1 && e.name == "王磊"));
        assert!(snap.others.iter().any(|e| e.student_id == s2 && e.name == "李鸣"));
    }

    #[test]
    fn multi_class_student_counts_as_current_not_other() {
        // 张浩同属 c1、c2;当前班取任一,他都在 current、不在 others。
        let conn = open_in_memory().unwrap();
        let c1 = classes::create_class(&conn, "三2班", "").unwrap();
        let c2 = classes::create_class(&conn, "三1班", "").unwrap();
        let s = students::create_student(&conn, c1, "张浩", "").unwrap();
        students::add_student_to_class(&conn, s, c2).unwrap();
        let snap = load_roster(&conn, Some(c1)).unwrap();
        assert!(snap.current.iter().any(|e| e.student_id == s));
        assert!(!snap.others.iter().any(|e| e.student_id == s));
    }

    // ── 安全契约:显式作用域测试 ──────────────────────────────────────────

    #[test]
    fn single_class_student_is_current_in_own_class_and_other_elsewhere() {
        // 只在 A 班的学生:load A → 在 A.current;load B → 在 B.others。
        let conn = open_in_memory().unwrap();
        let a = classes::create_class(&conn, "A班", "").unwrap();
        let b = classes::create_class(&conn, "B班", "").unwrap();
        let s = students::create_student(&conn, a, "张浩", "").unwrap();
        // 让 B 至少有个成员,证明 A-only 学生不会串进 B.current。
        let sb = students::create_student(&conn, b, "王一诺", "").unwrap();

        let snap_a = load_roster(&conn, Some(a)).unwrap();
        assert!(snap_a.current.iter().any(|e| e.student_id == s));
        assert!(!snap_a.others.iter().any(|e| e.student_id == s));

        let snap_b = load_roster(&conn, Some(b)).unwrap();
        // A-only 学生在 B 视角属于 others,绝不进 B.current(跨班安全铁律)。
        assert!(!snap_b.current.iter().any(|e| e.student_id == s));
        assert!(snap_b.others.iter().any(|e| e.student_id == s));
        // B 自己的成员在 B.current、不在 B.others。
        assert!(snap_b.current.iter().any(|e| e.student_id == sb));
        assert!(!snap_b.others.iter().any(|e| e.student_id == sb));
    }

    #[test]
    fn empty_class_has_empty_current_but_others_present() {
        // 空班(有班无成员)→ current 空;别班学生落入 others。
        let conn = open_in_memory().unwrap();
        let empty = classes::create_class(&conn, "空班", "").unwrap();
        let other = classes::create_class(&conn, "别班", "").unwrap();
        let s = students::create_student(&conn, other, "李鸣", "").unwrap();
        let snap = load_roster(&conn, Some(empty)).unwrap();
        assert!(snap.current.is_empty());
        assert!(snap.others.iter().any(|e| e.student_id == s));
    }

    #[test]
    fn classless_global_student_appears_in_neither_list() {
        // 无任何班级成员行的全局学生:RosterEntry 需要代表 class_id,故 others
        // 也无法承载它 → 既不在 current 也不在 others,交由 matcher 步骤5 走候选
        // (保守、不会误自动绑定;安全)。
        let conn = open_in_memory().unwrap();
        let a = classes::create_class(&conn, "A班", "").unwrap();
        let cur = classes::create_class(&conn, "当前班", "").unwrap();
        let s = students::create_student(&conn, a, "张浩", "").unwrap();
        students::remove_student_from_class(&conn, s, a).unwrap(); // 移出唯一班级
        let snap = load_roster(&conn, Some(cur)).unwrap();
        assert!(!snap.current.iter().any(|e| e.student_id == s));
        assert!(!snap.others.iter().any(|e| e.student_id == s));
    }

    #[test]
    fn aliases_attach_only_to_owning_student() {
        // 别名按 student_id 归属:各自的别名不串号。
        let conn = open_in_memory().unwrap();
        let c1 = classes::create_class(&conn, "三2班", "").unwrap();
        let c2 = classes::create_class(&conn, "三1班", "").unwrap();
        let s1 = students::create_student(&conn, c1, "张浩", "").unwrap();
        let s2 = students::create_student(&conn, c2, "李鸣", "").unwrap();
        aliases::add_alias(&conn, s1, "小浩", crate::store::ALIAS_NICKNAME).unwrap();
        aliases::add_alias(&conn, s2, "鸣鸣", crate::store::ALIAS_NICKNAME).unwrap();
        aliases::add_alias(&conn, s2, "李妈妈", crate::store::ALIAS_PARENT_TITLE).unwrap();
        let snap = load_roster(&conn, Some(c1)).unwrap();
        let cur = snap.current.iter().find(|e| e.student_id == s1).unwrap();
        assert_eq!(cur.aliases.len(), 1);
        assert_eq!(cur.aliases[0].alias, "小浩");
        let oth = snap.others.iter().find(|e| e.student_id == s2).unwrap();
        assert_eq!(oth.aliases.len(), 2); // others 也带全局别名
    }

    // ── build_event_cards(matcher 结论 → 前端事件卡)──────────────────────

    fn parsed_event(person_ref: &str, summary: &str, tags: Vec<String>) -> ParsedEvent {
        ParsedEvent {
            person_ref: person_ref.into(),
            summary: summary.into(),
            tags,
            severity: "mid".into(),
            sentiment: "neutral".into(),
            occurred_at: "2026-07-12".into(),
            todo: None,
        }
    }

    #[test]
    fn build_cards_maps_outcomes_and_adds_parent_feedback_tag() {
        let conn = open_in_memory().unwrap();
        let c1 = classes::create_class(&conn, "三2班", "").unwrap();
        let s1 = students::create_student(&conn, c1, "张浩", "").unwrap();
        let snap = load_roster(&conn, Some(c1)).unwrap();
        let parsed = ParseOutput {
            events: vec![
                ParsedEvent {
                    person_ref: "张浩妈妈".into(),
                    summary: "家长反馈".into(),
                    tags: vec![],
                    severity: "mid".into(),
                    sentiment: "negative".into(),
                    occurred_at: "2026-07-12".into(),
                    todo: None,
                },
                ParsedEvent {
                    person_ref: "赵六".into(),
                    summary: "新面孔".into(),
                    tags: vec![],
                    severity: "low".into(),
                    sentiment: "neutral".into(),
                    occurred_at: "2026-07-12".into(),
                    todo: None,
                },
            ],
            unknown_persons: vec![],
        };
        let cards = build_event_cards(&parsed, &snap);
        // 张浩妈妈 → 剥出张浩精确命中 → Bound + 家长沟通标签
        match &cards[0].binding {
            CardBinding::Bound { student_id, .. } => assert_eq!(*student_id, s1),
            b => panic!("应 Bound,实际 {b:?}"),
        }
        assert!(cards[0].parent_feedback);
        assert!(cards[0].tags.contains(&"家长沟通".to_string()));
        // 赵六 未命中 → Candidate
        match &cards[1].binding {
            CardBinding::Candidate { name } => assert_eq!(name, "赵六"),
            b => panic!("应 Candidate,实际 {b:?}"),
        }
    }

    #[test]
    fn build_cards_empty_events_yields_empty() {
        let conn = open_in_memory().unwrap();
        let c1 = classes::create_class(&conn, "三2班", "").unwrap();
        let snap = load_roster(&conn, Some(c1)).unwrap();
        let parsed = ParseOutput { events: vec![], unknown_persons: vec![] };
        assert!(build_event_cards(&parsed, &snap).is_empty());
    }

    #[test]
    fn build_cards_other_class_hit_yields_picker() {
        // 当前班张浩,原话「李鸣」命中其他班 → 跨班选择器(绝不自动绑定)。
        let conn = open_in_memory().unwrap();
        let c1 = classes::create_class(&conn, "三2班", "").unwrap();
        let c2 = classes::create_class(&conn, "三1班", "").unwrap();
        students::create_student(&conn, c1, "张浩", "").unwrap();
        let s2 = students::create_student(&conn, c2, "李鸣", "").unwrap();
        let snap = load_roster(&conn, Some(c1)).unwrap();
        let parsed = ParseOutput {
            events: vec![parsed_event("李鸣", "上课积极", vec![])],
            unknown_persons: vec![],
        };
        let cards = build_event_cards(&parsed, &snap);
        match &cards[0].binding {
            CardBinding::Picker { reason, candidates } => {
                assert_eq!(*reason, crate::matcher::PickReason::OtherClass);
                assert_eq!(candidates[0].student_id, s2);
            }
            b => panic!("应 Picker,实际 {b:?}"),
        }
        assert!(!cards[0].parent_feedback);
    }

    #[test]
    fn build_cards_does_not_duplicate_parent_feedback_tag() {
        // 事件已自带「家长沟通」标签时,不重复追加。
        let conn = open_in_memory().unwrap();
        let c1 = classes::create_class(&conn, "三2班", "").unwrap();
        students::create_student(&conn, c1, "张浩", "").unwrap();
        let snap = load_roster(&conn, Some(c1)).unwrap();
        let parsed = ParseOutput {
            events: vec![parsed_event("张浩妈妈", "家长反馈", vec!["家长沟通".into()])],
            unknown_persons: vec![],
        };
        let cards = build_event_cards(&parsed, &snap);
        assert!(cards[0].parent_feedback);
        let count = cards[0].tags.iter().filter(|t| *t == "家长沟通").count();
        assert_eq!(count, 1, "家长沟通 标签不应重复: {:?}", cards[0].tags);
    }

    #[test]
    fn build_cards_carries_through_event_fields() {
        // occurred_at / severity / sentiment / todo / summary 原样贯穿到卡片。
        let conn = open_in_memory().unwrap();
        let c1 = classes::create_class(&conn, "三2班", "").unwrap();
        let snap = load_roster(&conn, Some(c1)).unwrap();
        let parsed = ParseOutput {
            events: vec![ParsedEvent {
                person_ref: "赵六".into(),
                summary: "未交作业".into(),
                tags: vec!["作业异常".into()],
                severity: "high".into(),
                sentiment: "negative".into(),
                occurred_at: "2026-05-01".into(),
                todo: Some(ParsedTodo { content: "提醒补交".into(), due_at: Some("2026-05-02".into()) }),
            }],
            unknown_persons: vec![],
        };
        let cards = build_event_cards(&parsed, &snap);
        let c = &cards[0];
        assert_eq!(c.person_ref, "赵六");
        assert_eq!(c.summary, "未交作业");
        assert_eq!(c.severity, "high");
        assert_eq!(c.sentiment, "negative");
        assert_eq!(c.occurred_at, "2026-05-01");
        assert_eq!(c.tags, vec!["作业异常".to_string()]);
        assert_eq!(c.todo.as_ref().unwrap().content, "提醒补交");
        assert!(!c.parent_feedback);
        assert!(matches!(c.binding, CardBinding::Candidate { .. }));
    }

    // ── confirm / rematch / park / cancel / create_student|class ──────────

    #[test]
    fn confirm_writes_events_todos_candidates_and_marks_confirmed() {
        let mut conn = open_in_memory().unwrap();
        let c1 = classes::create_class(&conn, "c", "").unwrap();
        let s1 = students::create_student(&conn, c1, "张浩", "").unwrap();
        let rid =
            records::insert_raw_record(&conn, Some(c1), "voice", "raw", None, "doubao", "pending")
                .unwrap();
        let payload = ConfirmPayload {
            record_id: rid,
            class_id: Some(c1),
            events: vec![
                ConfirmEvent {
                    student_id: Some(s1),
                    candidate_name: None,
                    new_student_name: None,
                    summary: "未交作业".into(),
                    tags: vec!["作业异常".into()],
                    severity: "mid".into(),
                    sentiment: "negative".into(),
                    occurred_at: "2026-07-12".into(),
                    todo: Some(ConfirmTodo { content: "跟进".into(), due_at: None }),
                    skip: false,
                },
                ConfirmEvent {
                    student_id: None,
                    candidate_name: Some("李明".into()),
                    new_student_name: None,
                    summary: "家长反馈".into(),
                    tags: vec![],
                    severity: "mid".into(),
                    sentiment: "neutral".into(),
                    occurred_at: "2026-07-12".into(),
                    todo: None,
                    skip: false,
                },
                ConfirmEvent {
                    student_id: None,
                    candidate_name: Some("忽略他".into()),
                    new_student_name: None,
                    summary: "x".into(),
                    tags: vec![],
                    severity: "low".into(),
                    sentiment: "neutral".into(),
                    occurred_at: "2026-07-12".into(),
                    todo: None,
                    skip: true,
                },
            ],
        };
        confirm(&mut conn, &payload).unwrap();
        assert_eq!(records::list_events_for_student(&conn, s1).unwrap().len(), 1);
        assert_eq!(records::list_todos_for_student(&conn, s1).unwrap().len(), 1);
        // 候选:李明 写入(pending);skip 的「忽略他」不写事件也不写候选。
        assert_eq!(records::list_candidates_by_status(&conn, "pending").unwrap().len(), 1);
        assert_eq!(records::list_events_for_record(&conn, rid).unwrap().len(), 2);
        assert_eq!(records::get_raw_record(&conn, rid).unwrap().unwrap().status, "confirmed");
    }

    #[test]
    fn confirm_is_atomic_and_rolls_back_on_failure() {
        // 事务性:第一条合法、第二条指向不存在的学生(events.student_id 外键
        // 失败)→ 整体回滚,首条事件不残留、记录仍为 pending。
        let mut conn = open_in_memory().unwrap();
        let c1 = classes::create_class(&conn, "c", "").unwrap();
        let s1 = students::create_student(&conn, c1, "张浩", "").unwrap();
        let rid =
            records::insert_raw_record(&conn, Some(c1), "text", "raw", None, "", "pending").unwrap();
        let payload = ConfirmPayload {
            record_id: rid,
            class_id: Some(c1),
            events: vec![
                ConfirmEvent {
                    student_id: Some(s1),
                    candidate_name: None,
                    new_student_name: None,
                    summary: "先写这条".into(),
                    tags: vec![],
                    severity: "mid".into(),
                    sentiment: "neutral".into(),
                    occurred_at: "2026-07-12".into(),
                    todo: None,
                    skip: false,
                },
                ConfirmEvent {
                    student_id: Some(999_999),
                    candidate_name: None,
                    new_student_name: None,
                    summary: "触发外键失败".into(),
                    tags: vec![],
                    severity: "mid".into(),
                    sentiment: "neutral".into(),
                    occurred_at: "2026-07-12".into(),
                    todo: None,
                    skip: false,
                },
            ],
        };
        assert!(confirm(&mut conn, &payload).is_err());
        assert_eq!(records::list_events_for_record(&conn, rid).unwrap().len(), 0);
        assert_eq!(records::get_raw_record(&conn, rid).unwrap().unwrap().status, "pending");
    }

    #[test]
    fn confirm_new_student_name_builds_student_in_transaction_and_binds_event() {
        // 「新建学生」延后到确认保存:new_student_name 非空 → confirm() 在
        // 同一事务内新建学生,拿新 id 绑定这条事件(以及它的待办)。
        let mut conn = open_in_memory().unwrap();
        let c1 = classes::create_class(&conn, "c", "").unwrap();
        let rid =
            records::insert_raw_record(&conn, Some(c1), "voice", "raw", None, "doubao", "pending")
                .unwrap();
        let payload = ConfirmPayload {
            record_id: rid,
            class_id: Some(c1),
            events: vec![ConfirmEvent {
                student_id: None,
                candidate_name: None,
                new_student_name: Some("李明".into()),
                summary: "上课走神".into(),
                tags: vec![],
                severity: "mid".into(),
                sentiment: "neutral".into(),
                occurred_at: "2026-07-12".into(),
                todo: Some(ConfirmTodo { content: "提醒".into(), due_at: None }),
                skip: false,
            }],
        };
        confirm(&mut conn, &payload).unwrap();
        // 建库前没有任何学生,confirm 之后应该恰好新增一个,名字对得上。
        let all = students::list_students(&conn, Some(c1), None).unwrap();
        assert_eq!(all.len(), 1);
        let new_id = all[0].id;
        assert_eq!(all[0].name, "李明");
        assert_eq!(records::list_events_for_student(&conn, new_id).unwrap().len(), 1);
        assert_eq!(records::list_todos_for_student(&conn, new_id).unwrap().len(), 1);
        // 新建学生不是候选,不应残留在 candidates 表里。
        assert_eq!(records::list_candidates_by_status(&conn, "pending").unwrap().len(), 0);
        assert_eq!(records::get_raw_record(&conn, rid).unwrap().unwrap().status, "confirmed");
    }

    #[test]
    fn confirm_new_student_name_without_class_id_errs_and_rolls_back() {
        // 未选班级不能新建学生:整体应返回 Err,且不残留任何事件/状态变更。
        let mut conn = open_in_memory().unwrap();
        let rid =
            records::insert_raw_record(&conn, None, "text", "raw", None, "", "pending").unwrap();
        let payload = ConfirmPayload {
            record_id: rid,
            class_id: None,
            events: vec![ConfirmEvent {
                student_id: None,
                candidate_name: None,
                new_student_name: Some("李明".into()),
                summary: "上课走神".into(),
                tags: vec![],
                severity: "mid".into(),
                sentiment: "neutral".into(),
                occurred_at: "2026-07-12".into(),
                todo: None,
                skip: false,
            }],
        };
        let err = confirm(&mut conn, &payload).unwrap_err();
        assert!(err.contains("未选班级不能新建学生"));
        assert_eq!(records::list_events_for_record(&conn, rid).unwrap().len(), 0);
        assert_eq!(records::get_raw_record(&conn, rid).unwrap().unwrap().status, "pending");
    }

    #[test]
    fn confirm_new_student_name_blank_errs_and_rolls_back() {
        // 空白姓名不得静默建出空名学生:整体 Err + 回滚(与 create_student_core 一致)。
        let mut conn = open_in_memory().unwrap();
        let c1 = classes::create_class(&conn, "三2班", "").unwrap();
        let rid =
            records::insert_raw_record(&conn, Some(c1), "text", "raw", None, "", "pending").unwrap();
        let payload = ConfirmPayload {
            record_id: rid,
            class_id: Some(c1),
            events: vec![ConfirmEvent {
                student_id: None,
                candidate_name: None,
                new_student_name: Some("   ".into()),
                summary: "上课走神".into(),
                tags: vec![],
                severity: "mid".into(),
                sentiment: "neutral".into(),
                occurred_at: "2026-07-12".into(),
                todo: None,
                skip: false,
            }],
        };
        let err = confirm(&mut conn, &payload).unwrap_err();
        assert!(err.contains("学生姓名不能为空"));
        assert_eq!(records::list_events_for_record(&conn, rid).unwrap().len(), 0);
        assert!(students::list_students(&conn, Some(c1), None).unwrap().is_empty());
    }

    #[test]
    fn rematch_rebinds_when_switching_class() {
        let conn = open_in_memory().unwrap();
        let c1 = classes::create_class(&conn, "三2班", "").unwrap();
        let c2 = classes::create_class(&conn, "三1班", "").unwrap();
        let s1 = students::create_student(&conn, c1, "张浩", "").unwrap();
        let ev = ParsedEvent {
            person_ref: "张浩".into(),
            summary: "s".into(),
            tags: vec![],
            severity: "mid".into(),
            sentiment: "neutral".into(),
            occurred_at: "2026-07-12".into(),
            todo: None,
        };
        // 在 c1:精确命中 → Bound
        let cards = rematch(&conn, vec![ev.clone()], Some(c1)).unwrap();
        assert!(matches!(cards[0].binding, CardBinding::Bound { student_id, .. } if student_id == s1));
        // 切到 c2(c2 名单里没有张浩)→ 不再自动绑定。张浩是 c1 的全局学生,
        // 从 c2 视角落入 others → 跨班选择器(跨班安全铁律:绝不静默自动绑定,
        // 也不当作全新候选),证明切班确实按新名单重算了绑定态。
        let cards = rematch(&conn, vec![ev], Some(c2)).unwrap();
        assert!(matches!(
            cards[0].binding,
            CardBinding::Picker { reason: crate::matcher::PickReason::OtherClass, .. }
        ));
    }

    #[test]
    fn rematch_yields_candidate_when_person_unknown_globally() {
        // 切到没有该学生、且该学生不属于任何班的场景 → 真正未命中 → Candidate。
        let conn = open_in_memory().unwrap();
        let c2 = classes::create_class(&conn, "三1班", "").unwrap();
        let ev = ParsedEvent {
            person_ref: "查无此人".into(),
            summary: "s".into(),
            tags: vec![],
            severity: "mid".into(),
            sentiment: "neutral".into(),
            occurred_at: "2026-07-12".into(),
            todo: None,
        };
        let cards = rematch(&conn, vec![ev], Some(c2)).unwrap();
        assert!(matches!(cards[0].binding, CardBinding::Candidate { .. }));
    }

    #[test]
    fn park_sets_inbox_regardless_of_source() {
        let conn = open_in_memory().unwrap();
        let c1 = classes::create_class(&conn, "c", "").unwrap();
        let voice =
            records::insert_raw_record(&conn, Some(c1), "voice", "r", None, "doubao", "pending")
                .unwrap();
        let text =
            records::insert_raw_record(&conn, Some(c1), "text", "r", None, "", "pending").unwrap();
        park(&conn, voice).unwrap();
        park(&conn, text).unwrap();
        assert_eq!(records::get_raw_record(&conn, voice).unwrap().unwrap().status, "inbox");
        assert_eq!(records::get_raw_record(&conn, text).unwrap().unwrap().status, "inbox");
    }

    #[test]
    fn cancel_voice_parks_to_inbox_text_discards() {
        // USER DECISION 2026-07-12:取消时语音珍贵 → 存待整理可恢复;文字 → 丢弃。
        let conn = open_in_memory().unwrap();
        let c1 = classes::create_class(&conn, "c", "").unwrap();
        let voice =
            records::insert_raw_record(&conn, Some(c1), "voice", "r", None, "doubao", "pending")
                .unwrap();
        let text =
            records::insert_raw_record(&conn, Some(c1), "text", "r", None, "", "pending").unwrap();
        assert_eq!(cancel(&conn, voice).unwrap(), "inbox");
        assert_eq!(cancel(&conn, text).unwrap(), "discarded");
        assert_eq!(records::get_raw_record(&conn, voice).unwrap().unwrap().status, "inbox");
        assert_eq!(records::get_raw_record(&conn, text).unwrap().unwrap().status, "discarded");
    }

    #[test]
    fn discard_unconditionally_discards_regardless_of_source() {
        // 待整理页「丢弃」:不同于 cancel,语音记录也无条件转 discarded
        // (cancel 对语音会留在 inbox,无法真正丢弃一条待整理记录)。
        let conn = open_in_memory().unwrap();
        let c1 = classes::create_class(&conn, "c", "").unwrap();
        let voice = records::insert_raw_record(&conn, Some(c1), "voice", "r", None, "doubao", "inbox")
            .unwrap();
        let text = records::insert_raw_record(&conn, Some(c1), "text", "r", None, "", "inbox").unwrap();
        discard(&conn, voice).unwrap();
        discard(&conn, text).unwrap();
        assert_eq!(records::get_raw_record(&conn, voice).unwrap().unwrap().status, "discarded");
        assert_eq!(records::get_raw_record(&conn, text).unwrap().unwrap().status, "discarded");
    }

    #[test]
    fn create_student_core_creates_membership_and_rejects_blank() {
        let conn = open_in_memory().unwrap();
        let c1 = classes::create_class(&conn, "三2班", "").unwrap();
        // 空白姓名(trim 后为空)→ 拒绝,不落库。
        assert!(create_student_core(&conn, c1, "  ", None).is_err());
        // 正常创建 → 返回新 id,且成为当前班成员(load_roster 的 current 里能查到)。
        let sid = create_student_core(&conn, c1, " 王五 ", Some("备注")).unwrap();
        let snap = load_roster(&conn, Some(c1)).unwrap();
        assert!(snap.current.iter().any(|e| e.student_id == sid && e.name == "王五"));
    }

    #[test]
    fn create_class_core_creates_and_rejects_blank() {
        let conn = open_in_memory().unwrap();
        assert!(create_class_core(&conn, "   ", None).is_err());
        let cid = create_class_core(&conn, " 四1班 ", None).unwrap();
        // 新班级可作为当前班加载(空名单)。
        assert!(load_roster(&conn, Some(cid)).unwrap().current.is_empty());
    }
}
