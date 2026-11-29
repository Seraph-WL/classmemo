//! 今日页 / 待整理 / 搜索 / 生成摘要 的聚合命令层。

use crate::store::{records, students, Candidate, Event, RawRecord, Student, Todo};
use rusqlite::Connection;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use tauri::Manager;

/// 自动重点关注的信号(死规则输入)。
pub struct FocusSignals {
    pub negative_last14: i64,
    pub any_high: bool,
    pub overdue_todo: bool,
}

/// V1 死规则(不调 AI):近 14 天负面 ≥2,或近 14 天任一 high,或有过期未完成待办
/// (过期待办与窗口无关)。窗口 14 天硬编码(来日可提为设置项)。
pub fn is_auto_focused(s: &FocusSignals) -> bool {
    s.negative_last14 >= 2 || s.any_high || s.overdue_todo
}

#[derive(Debug, Serialize)]
pub struct FocusedStudentDto {
    pub student: Student,
    pub reason: String,
    pub manual: bool,
}

/// 今日页「正向表现」一条(带学生名——原先只有 `Event` 的
/// `student_id`,前端展示不出「是谁」)。`student_id` 为空(留档候选,未绑定
/// 学生)时 `student_name` 也为空。
#[derive(Debug, Serialize)]
pub struct PositiveEvent {
    pub id: i64,
    pub summary: String,
    pub student_id: Option<i64>,
    pub student_name: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct TodayOverviewDto {
    pub today_records: i64,
    pub inbox_count: i64,
    pub todo_count: i64,
    pub focused: Vec<FocusedStudentDto>,
    pub positive_today: Vec<PositiveEvent>,
    pub todos_today: Vec<Todo>,
}

fn auto_reason(neg: i64, high: bool, overdue: bool) -> String {
    let mut parts = Vec::new();
    if neg >= 2 {
        parts.push(format!("近 14 天 {neg} 条负面"));
    }
    if high {
        parts.push("有高严重度事件".to_string());
    }
    if overdue {
        parts.push("有过期待办".to_string());
    }
    parts.join(" · ")
}

/// 今日页整体概览:全局统计 + 重点关注(手动 ∪ 自动死规则;
/// 全局学生模型下,本函数不按班过滤)。
pub fn compute_today_overview(conn: &Connection) -> rusqlite::Result<TodayOverviewDto> {
    let today_records = conn.query_row(
        "SELECT COUNT(*) FROM raw_records WHERE date(created_at)=date('now','localtime') AND status<>'discarded'",
        [], |r| r.get(0),
    )?;
    // 待整理 = 所有「未了结」原始记录(inbox 解析失败 + pending 确认中断/孤儿),
    // 与 build_inbox / 待整理页显示口径一致(否则今日页角标数会少于待整理实际条数)。
    let inbox_count = conn.query_row(
        "SELECT COUNT(*) FROM raw_records WHERE status IN ('inbox','pending')",
        [],
        |r| r.get(0),
    )?;
    let todo_count = conn.query_row("SELECT COUNT(*) FROM todos WHERE done=0", [], |r| r.get(0))?;

    // 近 14 天:每生负面数 + 是否有 high。
    let mut neg: HashMap<i64, i64> = HashMap::new();
    let mut high: HashSet<i64> = HashSet::new();
    {
        let mut stmt = conn.prepare(
            "SELECT student_id,
                    SUM(CASE WHEN sentiment='negative' THEN 1 ELSE 0 END),
                    MAX(CASE WHEN severity='high' THEN 1 ELSE 0 END)
             FROM events
             WHERE student_id IS NOT NULL AND occurred_at >= date('now','-14 day','localtime')
             GROUP BY student_id",
        )?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?)))?;
        for row in rows {
            let (sid, n, h) = row?;
            if n > 0 {
                neg.insert(sid, n);
            }
            if h > 0 {
                high.insert(sid);
            }
        }
    }
    // 过期未完成待办的学生。due_at 兼容仅日期(旧数据/未指定时间)与带时间
    // 两种格式:仅日期(length<=10)视为「当天 23:59 前都不算过期」
    // ——不能直接拿 "YYYY-MM-DD" 跟 "YYYY-MM-DD HH:MM" 做字符串比较,那样今天
    // 到了 00:00 就会被判定过期;带时间的按分钟精度直接跟当前时刻比较。
    let mut overdue: HashSet<i64> = HashSet::new();
    {
        let mut stmt = conn.prepare(
            "SELECT DISTINCT student_id FROM todos
             WHERE done=0 AND student_id IS NOT NULL AND due_at IS NOT NULL
               AND (CASE WHEN length(due_at)<=10 THEN due_at || ' 23:59' ELSE due_at END)
                   < strftime('%Y-%m-%d %H:%M','now','localtime')",
        )?;
        for row in stmt.query_map([], |r| r.get::<_, i64>(0))? {
            overdue.insert(row?);
        }
    }

    // 焦点学生 = 手动标记(按 focused_at 倒序在前)∪ 自动死规则命中。
    // 先把两批 id 各自按序收集好,再**一次性批量取学生**(替代逐个 get_student 的
    // N+1),最后按原顺序查表组装,保序不变。
    let mut manual_stmt =
        conn.prepare("SELECT id FROM students WHERE focused=1 ORDER BY focused_at DESC, id")?;
    let manual_ids: Vec<i64> = manual_stmt.query_map([], |r| r.get(0))?.filter_map(Result::ok).collect();
    let manual_set: HashSet<i64> = manual_ids.iter().copied().collect();
    // 自动命中(排除已手动),id 升序稳定。
    let mut auto_ids: Vec<i64> = neg.keys().chain(high.iter()).chain(overdue.iter()).copied().collect();
    auto_ids.sort_unstable();
    auto_ids.dedup();
    auto_ids.retain(|id| {
        !manual_set.contains(id)
            && is_auto_focused(&FocusSignals {
                negative_last14: *neg.get(id).unwrap_or(&0),
                any_high: high.contains(id),
                overdue_todo: overdue.contains(id),
            })
    });

    // 手动 ∪ 自动 的全部学生一次查回,循环内查表(而非逐个查库)。
    let mut all_ids = manual_ids.clone();
    all_ids.extend(auto_ids.iter().copied());
    let students_map = students::get_students_by_ids(conn, &all_ids)?;

    let mut focused: Vec<FocusedStudentDto> = Vec::new();
    for id in &manual_ids {
        if let Some(st) = students_map.get(id) {
            focused.push(FocusedStudentDto { student: st.clone(), reason: "你手动标记重点关注".into(), manual: true });
        }
    }
    for id in &auto_ids {
        if let Some(st) = students_map.get(id) {
            let reason = auto_reason(*neg.get(id).unwrap_or(&0), high.contains(id), overdue.contains(id));
            focused.push(FocusedStudentDto { student: st.clone(), reason, manual: false });
        }
    }

    // 正向表现补学生名:没有绑定学生(候选/未命中)时 student_name
    // 留空,前端据此决定是否可点击跳档案。同样批量取名,循环内不再逐个查库。
    let pos_events = records::list_positive_events_today(conn)?;
    let pos_ids: Vec<i64> = pos_events.iter().filter_map(|e| e.student_id).collect();
    let pos_map = students::get_students_by_ids(conn, &pos_ids)?;
    let positive_today: Vec<PositiveEvent> = pos_events
        .into_iter()
        .map(|e| PositiveEvent {
            id: e.id,
            summary: e.summary,
            student_name: e.student_id.and_then(|sid| pos_map.get(&sid).map(|s| s.name.clone())),
            student_id: e.student_id,
        })
        .collect();

    Ok(TodayOverviewDto {
        today_records,
        inbox_count,
        todo_count,
        focused,
        positive_today,
        todos_today: records::list_open_todos(conn)?,
    })
}

#[tauri::command]
pub fn today_overview(app: tauri::AppHandle) -> Result<TodayOverviewDto, String> {
    let db = app.state::<crate::store::Db>();
    let conn = db.0.lock().unwrap();
    compute_today_overview(&conn).map_err(|e| e.to_string())
}

// ── 待整理(失败记录 + pending 候选)+ 候选关联/新建/忽略 ──

#[derive(Debug, Serialize)]
pub struct InboxCandidateDto {
    pub candidate: Candidate,
    pub raw_text: String,
    pub class_id: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct InboxDto {
    pub records: Vec<RawRecord>,
    pub candidates: Vec<InboxCandidateDto>,
}

/// 待整理页聚合:解析失败转 inbox 的原始记录 + 卡在 pending 的记录
/// (重新解析后 inbox→pending、或确认中途放弃导致的「孤儿」,原文未丢只是
/// UI 曾经不显示)+ 全部 pending 候选(候选带上其首次出现那条记录
/// 的原文,便于老师回看上下文再决定关联)。
pub fn build_inbox(conn: &Connection) -> rusqlite::Result<InboxDto> {
    let records = records::list_unresolved_records(conn)?;
    let pending = records::list_candidates_by_status(conn, crate::store::CAND_PENDING)?;
    let mut candidates = Vec::with_capacity(pending.len());
    for c in pending {
        let raw_text = records::get_raw_record(conn, c.first_record_id)?
            .map(|r| r.raw_text)
            .unwrap_or_default();
        candidates.push(InboxCandidateDto { class_id: c.class_id, raw_text, candidate: c });
    }
    Ok(InboxDto { records, candidates })
}

/// 关联候选到学生:候选转 linked + 把该候选名下(同记录、未绑定)的事件与待办
/// 回填 student_id(即「已关联,家长反馈已写入他的档案」)。
pub fn bind_candidate(conn: &mut Connection, candidate_id: i64, student_id: i64) -> rusqlite::Result<()> {
    let cand = records::list_candidates_by_status(conn, crate::store::CAND_PENDING)?
        .into_iter()
        .find(|c| c.id == candidate_id);
    let Some(cand) = cand else { return Ok(()) };
    let tx = conn.transaction()?;
    tx.execute(
        "UPDATE candidates SET status='linked', linked_student_id=?2 WHERE id=?1",
        rusqlite::params![candidate_id, student_id],
    )?;
    tx.execute(
        "UPDATE todos SET student_id=?1 WHERE event_id IN
           (SELECT id FROM events WHERE candidate_name=?2 AND record_id=?3 AND student_id IS NULL)",
        rusqlite::params![student_id, cand.name, cand.first_record_id],
    )?;
    tx.execute(
        "UPDATE events SET student_id=?1 WHERE candidate_name=?2 AND record_id=?3 AND student_id IS NULL",
        rusqlite::params![student_id, cand.name, cand.first_record_id],
    )?;
    tx.commit()
}

#[tauri::command]
pub fn list_inbox(app: tauri::AppHandle) -> Result<InboxDto, String> {
    let db = app.state::<crate::store::Db>();
    let conn = db.0.lock().unwrap();
    build_inbox(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn link_candidate(app: tauri::AppHandle, candidate_id: i64, student_id: i64) -> Result<(), String> {
    let db = app.state::<crate::store::Db>();
    let mut conn = db.0.lock().unwrap();
    bind_candidate(&mut conn, candidate_id, student_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn new_student_for_candidate(app: tauri::AppHandle, candidate_id: i64, class_id: i64, name: String) -> Result<i64, String> {
    let db = app.state::<crate::store::Db>();
    let mut conn = db.0.lock().unwrap();
    let sid = students::create_student(&conn, class_id, name.trim(), "").map_err(|e| e.to_string())?;
    bind_candidate(&mut conn, candidate_id, sid).map_err(|e| e.to_string())?;
    Ok(sid)
}

#[tauri::command]
pub fn ignore_candidate(app: tauri::AppHandle, candidate_id: i64) -> Result<(), String> {
    let db = app.state::<crate::store::Db>();
    let conn = db.0.lock().unwrap();
    records::resolve_candidate(&conn, candidate_id, crate::store::CAND_IGNORED, None).map_err(|e| e.to_string())
}

// ── 全局搜索 + 手动生成学情摘要 ───────────────────────────────────────────

#[derive(Debug, Serialize)]
pub struct SearchHit {
    pub kind: String,             // "student" | "event" | "todo" | "record"
    pub id: i64,
    pub title: String,
    pub subtitle: String,
    pub student_id: Option<i64>,  // 供前端跳学生档案
}

/// 转义 LIKE 模式里的通配符,让用户输入按**字面**匹配(原先 `%{q}%`
/// 未转义,搜 "50%" / "a_b" 里的 `%`/`_` 会被当通配符)。先转反斜杠自身(避免
/// 二次转义),再转 `%`/`_`;配合 SQL 的 `ESCAPE '\'` 使用。
fn escape_like_pattern(s: &str) -> String {
    s.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_")
}

/// 搜索:LIKE 跨 students.name(+pinyin)/ events.summary / todos.content /
/// raw_records.raw_text。学生在前,便于「搜人名直达档案」。
pub fn search(conn: &Connection, query: &str) -> rusqlite::Result<Vec<SearchHit>> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(Vec::new());
    }
    // 转义后拼 `%...%`,各 LIKE 带 `ESCAPE '\'`,使 %/_ 按字面匹配。
    let like = format!("%{}%", escape_like_pattern(q));
    let mut hits = Vec::new();

    let mut st = conn.prepare("SELECT id, name FROM students WHERE name LIKE ?1 ESCAPE '\\' OR pinyin LIKE ?1 ESCAPE '\\' LIMIT 50")?;
    for row in st.query_map([&like], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))? {
        let (id, name) = row?;
        hits.push(SearchHit { kind: "student".into(), id, title: name, subtitle: "学生".into(), student_id: Some(id) });
    }
    let mut ev = conn.prepare("SELECT id, summary, student_id, occurred_at FROM events WHERE summary LIKE ?1 ESCAPE '\\' ORDER BY occurred_at DESC LIMIT 50")?;
    for row in ev.query_map([&like], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<i64>>(2)?, r.get::<_, String>(3)?)))? {
        let (id, summary, sid, occurred) = row?;
        hits.push(SearchHit { kind: "event".into(), id, title: summary, subtitle: format!("事件 · {occurred}"), student_id: sid });
    }
    let mut td = conn.prepare("SELECT id, content, student_id FROM todos WHERE content LIKE ?1 ESCAPE '\\' LIMIT 50")?;
    for row in td.query_map([&like], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<i64>>(2)?)))? {
        let (id, content, sid) = row?;
        hits.push(SearchHit { kind: "todo".into(), id, title: content, subtitle: "待办".into(), student_id: sid });
    }
    let mut rc = conn.prepare("SELECT id, raw_text FROM raw_records WHERE raw_text LIKE ?1 ESCAPE '\\' AND status<>'discarded' ORDER BY created_at DESC LIMIT 50")?;
    for row in rc.query_map([&like], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))? {
        let (id, raw) = row?;
        let snippet: String = raw.chars().take(40).collect();
        hits.push(SearchHit { kind: "record".into(), id, title: snippet, subtitle: "原始记录".into(), student_id: None });
    }
    Ok(hits)
}

const SUMMARY_SYSTEM: &str =
    "你是老师的学情助手。基于给定的学生近期事件与待办,写一段 3~5 句、客观、可执行的学情小结,先肯定亮点再点出需关注处,最后给一条具体建议。不要虚构记录里没有的信息。";

/// 拼 summary 的 user message(纯函数,可测)。
pub fn build_summary_user(name: &str, events: &[Event], todos: &[Todo]) -> String {
    let mut s = format!("学生:{name}\n近期事件:\n");
    for e in events.iter().take(20) {
        s.push_str(&format!("- [{}] {}({}/{})\n", e.occurred_at, e.summary, e.severity, e.sentiment));
    }
    if !todos.is_empty() {
        s.push_str("待办:\n");
        for t in todos.iter().take(20) {
            s.push_str(&format!("- {}{}\n", t.content, if t.done { "(已完成)" } else { "" }));
        }
    }
    s
}

#[tauri::command]
pub fn search_all(app: tauri::AppHandle, query: String) -> Result<Vec<SearchHit>, String> {
    let db = app.state::<crate::store::Db>();
    let conn = db.0.lock().unwrap();
    search(&conn, &query).map_err(|e| e.to_string())
}

/// 手动生成学生摘要:拉该生近期事件/待办拼 prompt,交给用户在设置里配的
/// LLM 服务商自由文本作答(不走 `parser::run_parse` 的 JSON 解析路径)。锁纪律:
/// 所有 Db 访问在下方短临界区内完成,`.await` 期间不持锁(与 `pipeline.rs`
/// `parse_existing` 同款写法)。
#[tauri::command]
pub async fn generate_student_summary(app: tauri::AppHandle, student_id: i64) -> Result<String, String> {
    let cfg = app.state::<crate::AppState>().config.read().unwrap().clone();
    let (name, events, todos) = {
        let db = app.state::<crate::store::Db>();
        let conn = db.0.lock().unwrap();
        let name = students::get_student(&conn, student_id)
            .map_err(|e| e.to_string())?
            .map(|s| s.name)
            .ok_or("学生不存在")?;
        let events = records::list_events_for_student(&conn, student_id).map_err(|e| e.to_string())?;
        let todos = records::list_todos_for_student(&conn, student_id).map_err(|e| e.to_string())?;
        (name, events, todos)
    };
    let provider = cfg.llm.provider.clone();
    let client = crate::llm::LlmClient::new(
        crate::llm::resolve_base_url(&provider, &cfg.llm.base_url_custom),
        cfg.secret(&crate::llm::key_name(&provider)),
        cfg.llm.model_per_provider.get(&provider).cloned().unwrap_or_default(),
    );
    let user = build_summary_user(&name, &events, &todos);
    let params = cfg.llm.params_for(&provider);
    // 重试恰好 1 次(镜像 `parser::run_parse` 的网络容错):真机验收发现某些
    // 第三方代理偶发丢连,解析靠 run_parse 的重试扛过去了、而摘要原先一发
    // 直取零重试,于是"解析正常、只有生成摘要失败"。这里补齐同款一次重试,
    // 消除这种不对称。`chat` 已把连接错误折叠成友好中文(不含 URL)。
    let mut last_err = String::new();
    let mut summary = None;
    for _ in 0..2u32 {
        match client.chat(SUMMARY_SYSTEM, &user, &params).await {
            Ok(s) => {
                summary = Some(s);
                break;
            }
            Err(e) => last_err = e,
        }
    }
    let summary = summary.ok_or(last_err)?;

    // 生成成功即落库(持久化,下次打开档案自动显示)。写库是快速的
    // 短临界区,与上面读数据同款「.await 期间不持锁」纪律——此处已无后续
    // await。
    {
        let db = app.state::<crate::store::Db>();
        let conn = db.0.lock().unwrap();
        crate::store::students::save_student_summary(&conn, student_id, &summary)
            .map_err(|e| e.to_string())?;
    }
    Ok(summary)
}

#[tauri::command]
pub fn set_todo_done(app: tauri::AppHandle, id: i64, done: bool) -> Result<(), String> {
    let db = app.state::<crate::store::Db>();
    let conn = db.0.lock().unwrap();
    crate::store::records::set_todo_done(&conn, id, done).map_err(|e| e.to_string())
}

/// 改已落库待办的内容/截止日(D:已保存数据可编辑——真机反馈「班级/学生 tab
/// 里已保存的数据不能改」)。内容 trim 后为空则拒绝(与 `create_student`/
/// `create_class` 同款空值校验)。`done` 走既有的 `set_todo_done`。
#[tauri::command]
pub fn update_todo(app: tauri::AppHandle, id: i64, content: String, due_at: Option<String>) -> Result<(), String> {
    let trimmed = content.trim();
    if trimmed.is_empty() {
        return Err("待办内容不能为空".into());
    }
    log::info!("[classmemo] update_todo(id={id})");
    let db = app.state::<crate::store::Db>();
    let conn = db.0.lock().unwrap();
    crate::store::records::update_todo(&conn, id, trimmed, due_at.as_deref()).map_err(|e| e.to_string())
}

// ── 右键菜单后端命令(前端在学生页/档案页/时间线行接入) ────────────────

/// 给学生临时加一条待办(右键菜单「加待办」,不挂靠任何事件——薄封装,复用
/// 既有 `records::insert_todo`,校验逻辑同 `update_todo`)。返回新 todo id。
#[tauri::command]
pub fn add_todo(
    app: tauri::AppHandle,
    student_id: i64,
    content: String,
    due_at: Option<String>,
) -> Result<i64, String> {
    let trimmed = content.trim();
    if trimmed.is_empty() {
        return Err("待办内容不能为空".into());
    }
    let db = app.state::<crate::store::Db>();
    let conn = db.0.lock().unwrap();
    let id = crate::store::records::insert_todo(
        &conn,
        &crate::store::records::NewTodo {
            student_id: Some(student_id),
            event_id: None,
            content: trimmed.to_string(),
            due_at,
        },
    )
    .map_err(|e| e.to_string())?;
    log::info!("[classmemo] add_todo 完成(student={student_id} todo={id})");
    Ok(id)
}

/// 删单条事件 + 它名下的待办(右键菜单「删除事件」,**不可逆**——二次确认在
/// 前端做)。事务原子见 `records::delete_event`。
#[tauri::command]
pub fn delete_event(app: tauri::AppHandle, id: i64) -> Result<(), String> {
    let db = app.state::<crate::store::Db>();
    let mut conn = db.0.lock().unwrap();
    crate::store::records::delete_event(&mut conn, id).map_err(|e| e.to_string())?;
    log::info!("[classmemo] delete_event 完成(event={id})");
    Ok(())
}

/// 编辑已保存事件的入参(D:已保存数据可编辑,同 `ConfirmEvent` 的字段子集
/// ——不含 student_id/candidate_name/new_student_name/todo/skip:绑定关系
/// 已定,编辑只改事件本身的展示字段)。
#[derive(Debug, Clone, serde::Deserialize)]
pub struct UpdateEventArgs {
    pub id: i64,
    pub summary: String,
    pub severity: String,
    pub sentiment: String,
    pub tags: Vec<String>,
    pub occurred_at: String,
}

/// 编辑已保存事件(右键菜单/时间线行「编辑」)。summary trim 后为空拒绝——
/// 摘要是事件的核心内容,不能允许空摘要静默落库。
#[tauri::command]
pub fn update_event(app: tauri::AppHandle, args: UpdateEventArgs) -> Result<(), String> {
    let trimmed = args.summary.trim();
    if trimmed.is_empty() {
        return Err("摘要不能为空".into());
    }
    let db = app.state::<crate::store::Db>();
    let conn = db.0.lock().unwrap();
    crate::store::records::update_event(
        &conn,
        args.id,
        trimmed,
        &args.severity,
        &args.sentiment,
        &args.tags,
        &args.occurred_at,
    )
    .map_err(|e| e.to_string())?;
    log::info!("[classmemo] update_event 完成(event={})", args.id);
    Ok(())
}

/// 「手动记一条」里可选的待办入参(不挂靠任何事件走既有 `add_todo`;这里
/// 挂靠 `add_event_core` 新建的那条事件,事务内一并写入)。
#[derive(Debug, Clone, serde::Deserialize)]
pub struct ManualTodoArgs {
    pub content: String,
    pub due_at: Option<String>,
}

/// 手动记一条学情事件的入参(AI/ASR 不可用或不想用时,老师能绕开
/// 文字/语音→LLM→确认页,直接给学生记一条)。
#[derive(Debug, Clone, serde::Deserialize)]
pub struct ManualEventArgs {
    pub student_id: i64,
    pub summary: String,
    pub severity: String,
    pub sentiment: String,
    pub tags: Vec<String>,
    pub occurred_at: String,
    pub todo: Option<ManualTodoArgs>,
}

/// 把值校验落在受控词表内,否则兜底默认值——本模块私有等价物,对应
/// `parser::coerce_enum`(该函数是 parser 模块私有,不能跨模块直接调用)。
fn coerce(v: &str, allowed: &[&str], default: &str) -> String {
    if allowed.contains(&v) {
        v.to_string()
    } else {
        default.to_string()
    }
}

/// 「手动记一条」核心事务:① 落一条 `source=manual`/`status=confirmed`
/// 的原始记录(手动录入不经解析,直接算已确认,`raw_text` 用摘要,方便待整理/
/// 学生档案「原始记录」区回看)② 写事件,绑定到指定学生 ③ 待办内容 trim 非空
/// 才写入、挂在新事件下。三步同一事务,任一步失败整体回滚,不留半条数据
/// (同 `pipeline::confirm` 的写法)。返回新事件 id。
pub fn add_event_core(conn: &mut Connection, args: &ManualEventArgs) -> Result<i64, String> {
    let summary = args.summary.trim();
    if summary.is_empty() {
        return Err("摘要不能为空".into());
    }
    let severity = coerce(&args.severity, &crate::parser::SEVERITIES, "mid");
    let sentiment = coerce(&args.sentiment, &crate::parser::SENTIMENTS, "neutral");
    let occurred_at = if args.occurred_at.trim().is_empty() {
        conn.query_row("SELECT date('now','localtime')", [], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?
    } else {
        args.occurred_at.trim().to_string()
    };

    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let record_id = records::insert_raw_record(
        &tx,
        None,
        records::SOURCE_MANUAL,
        summary,
        None,
        "",
        records::REC_CONFIRMED,
    )
    .map_err(|e| e.to_string())?;
    let event_id = records::insert_event(
        &tx,
        &records::NewEvent {
            record_id,
            student_id: Some(args.student_id),
            candidate_name: None,
            summary: summary.to_string(),
            tags: args.tags.clone(),
            severity,
            sentiment,
            occurred_at,
        },
    )
    .map_err(|e| e.to_string())?;
    if let Some(todo) = &args.todo {
        let content = todo.content.trim();
        if !content.is_empty() {
            records::insert_todo(
                &tx,
                &records::NewTodo {
                    student_id: Some(args.student_id),
                    event_id: Some(event_id),
                    content: content.to_string(),
                    due_at: todo.due_at.clone(),
                },
            )
            .map_err(|e| e.to_string())?;
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(event_id)
}

/// 手动记一条学情事件(档案页「+ 手动记一条」/ 右键菜单「手动记
/// 一条」共用)。薄封装,事务与校验见 `add_event_core`。返回新事件 id。
#[tauri::command]
pub fn add_event(app: tauri::AppHandle, args: ManualEventArgs) -> Result<i64, String> {
    let db = app.state::<crate::store::Db>();
    let mut conn = db.0.lock().unwrap();
    let student_id = args.student_id;
    let id = add_event_core(&mut conn, &args)?;
    log::info!("[classmemo] add_event 完成(student={student_id} event={id})");
    Ok(id)
}

// ── 班级页聚合 class_dashboard(统计 + 有动态 + 完整名单 + 可用标签) ──

#[derive(Debug, Serialize)]
pub struct StudentActivity {
    pub student: Student,
    pub recent_events: i64,
    pub tags: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct ClassDashboardDto {
    pub class: crate::store::Class,
    pub student_count: i64,
    pub week_records: i64,
    pub open_todos: i64,
    pub focused_count: i64,
    pub active: Vec<StudentActivity>,
    pub roster: Vec<Student>,
    pub available_tags: Vec<String>,
}

/// 班级页整体聚合(students 无 class_id,本班名单/统计
/// 一律走 `student_classes` JOIN;`list_students(Some(class_id))` 已走该 JOIN)。
/// 「有动态 / 本周」窗口是 7 天(班级活跃度),与今日页重点关注的 14 天窗口
/// 无关。
pub fn build_class_dashboard(conn: &Connection, class_id: i64) -> rusqlite::Result<ClassDashboardDto> {
    let class = crate::store::classes::get_class(conn, class_id)?
        .unwrap_or(crate::store::Class { id: class_id, name: String::new(), note: String::new(), archived: false, created_at: String::new() });
    let roster = students::list_students(conn, Some(class_id), None)?;
    let student_count = roster.len() as i64;
    let focused_count = roster.iter().filter(|s| s.focused).count() as i64;
    let week_records = conn.query_row(
        "SELECT COUNT(*) FROM raw_records WHERE class_id=?1 AND created_at >= date('now','-7 day','localtime') AND status<>'discarded'",
        [class_id], |r| r.get(0),
    )?;
    let open_todos = conn.query_row(
        "SELECT COUNT(*) FROM todos t JOIN student_classes sc ON sc.student_id=t.student_id WHERE sc.class_id=?1 AND t.done=0",
        [class_id], |r| r.get(0),
    )?;
    // 近 7 天每生事件数。
    let mut recent: HashMap<i64, i64> = HashMap::new();
    {
        let mut stmt = conn.prepare(
            "SELECT e.student_id, COUNT(*) FROM events e JOIN student_classes sc ON sc.student_id=e.student_id
             WHERE sc.class_id=?1 AND e.occurred_at >= date('now','-7 day','localtime') GROUP BY e.student_id",
        )?;
        for row in stmt.query_map([class_id], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)))? {
            let (sid, n) = row?;
            recent.insert(sid, n);
        }
    }
    // 有动态 = 重点关注 或 近 7 天有事件;附各生标签(从其全部事件汇总)。
    let mut active = Vec::new();
    let mut all_tags: HashSet<String> = HashSet::new();
    for s in &roster {
        let n = *recent.get(&s.id).unwrap_or(&0);
        if !s.focused && n == 0 {
            continue;
        }
        let mut tags: Vec<String> = Vec::new();
        for e in records::list_events_for_student(conn, s.id)? {
            for t in e.tags {
                if !tags.contains(&t) {
                    tags.push(t.clone());
                }
                all_tags.insert(t);
            }
        }
        active.push(StudentActivity { student: s.clone(), recent_events: n, tags });
    }
    // 重点关注排前,其次近期事件多的在前。
    active.sort_by(|a, b| b.student.focused.cmp(&a.student.focused).then(b.recent_events.cmp(&a.recent_events)));
    let mut available_tags: Vec<String> = all_tags.into_iter().collect();
    available_tags.sort();
    Ok(ClassDashboardDto { class, student_count, week_records, open_todos, focused_count, active, roster, available_tags })
}

#[tauri::command]
pub fn class_dashboard(app: tauri::AppHandle, class_id: i64) -> Result<ClassDashboardDto, String> {
    let db = app.state::<crate::store::Db>();
    let conn = db.0.lock().unwrap();
    build_class_dashboard(&conn, class_id).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{classes, open_in_memory, records, students};

    #[test]
    fn escape_like_pattern_escapes_wildcards() {
        // %/_ 及反斜杠本身按字面转义(反斜杠先转,避免二次转义)。
        assert_eq!(escape_like_pattern("50%"), "50\\%");
        assert_eq!(escape_like_pattern("a_b"), "a\\_b");
        assert_eq!(escape_like_pattern("x\\y"), "x\\\\y");
        assert_eq!(escape_like_pattern("张浩"), "张浩"); // 普通文本不动
    }

    #[test]
    fn search_treats_wildcards_as_literal() {
        // 搜 "50%" 只应命中字面含 "50%" 的学生,而不是把 % 当"任意字符"通配。
        let conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "c", "").unwrap();
        students::create_student(&conn, cid, "50%off", "").unwrap();
        students::create_student(&conn, cid, "50Xoff", "").unwrap();
        let hits = search(&conn, "50%").unwrap();
        let names: Vec<&str> = hits.iter().filter(|h| h.kind == "student").map(|h| h.title.as_str()).collect();
        assert!(names.contains(&"50%off"), "应命中字面 50%off: {names:?}");
        assert!(!names.contains(&"50Xoff"), "% 不该当通配符命中 50Xoff: {names:?}");
    }

    #[test]
    fn get_students_by_ids_batches_and_skips_missing() {
        let conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "c", "").unwrap();
        let a = students::create_student(&conn, cid, "张浩", "").unwrap();
        let b = students::create_student(&conn, cid, "李明", "").unwrap();
        assert!(students::get_students_by_ids(&conn, &[]).unwrap().is_empty()); // 空输入
        let map = students::get_students_by_ids(&conn, &[a, b, 999999]).unwrap();
        assert_eq!(map.len(), 2); // 缺失的 id 不出现
        assert_eq!(map.get(&a).unwrap().name, "张浩");
        assert_eq!(map.get(&b).unwrap().name, "李明");
    }

    #[test]
    fn auto_focus_death_rules() {
        assert!(is_auto_focused(&FocusSignals { negative_last14: 2, any_high: false, overdue_todo: false }));
        assert!(!is_auto_focused(&FocusSignals { negative_last14: 1, any_high: false, overdue_todo: false }));
        assert!(is_auto_focused(&FocusSignals { negative_last14: 0, any_high: true, overdue_todo: false }));
        assert!(is_auto_focused(&FocusSignals { negative_last14: 0, any_high: false, overdue_todo: true }));
        assert!(!is_auto_focused(&FocusSignals { negative_last14: 0, any_high: false, overdue_todo: false }));
    }

    #[test]
    fn today_overview_includes_manual_and_auto_focused() {
        let conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "c", "").unwrap();
        let manual = students::create_student(&conn, cid, "手动生", "").unwrap();
        students::set_student_focused(&conn, manual, true).unwrap();
        let auto = students::create_student(&conn, cid, "两负面", "").unwrap();
        let rid = records::insert_raw_record(&conn, Some(cid), "text", "r", None, "", "confirmed").unwrap();
        for _ in 0..2 {
            records::insert_event(&conn, &records::NewEvent {
                record_id: rid, student_id: Some(auto), candidate_name: None,
                summary: "s".into(), tags: vec![], severity: "mid".into(),
                sentiment: "negative".into(), occurred_at: chrono_today(&conn),
            }).unwrap();
        }
        let o = compute_today_overview(&conn).unwrap();
        let ids: Vec<i64> = o.focused.iter().map(|f| f.student.id).collect();
        assert!(ids.contains(&manual) && ids.contains(&auto));
        assert!(o.focused[0].manual); // 手动排最前
        assert!(o.todo_count >= 0);
    }

    // 取 SQLite 的今天日期,确保事件落在近 14 天窗口内。
    fn chrono_today(conn: &rusqlite::Connection) -> String {
        conn.query_row("SELECT date('now','localtime')", [], |r| r.get(0)).unwrap()
    }

    // ── 过期判定改为「时间感知」,须兼容仅日期的旧数据 ──────────

    #[test]
    fn overdue_todo_date_only_due_today_is_not_overdue() {
        // 仅日期(旧格式/未选具体时间)due_at = 今天,应视为「今天结束前都不算
        // 过期」——不能因为过了 00:00 就被判定过期(否则今天布置、今天到期的
        // 待办一创建就立刻「过期」)。
        let conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "c", "").unwrap();
        let sid = students::create_student(&conn, cid, "仅日期生", "").unwrap();
        records::insert_todo(&conn, &records::NewTodo {
            student_id: Some(sid), event_id: None, content: "今天到期".into(),
            due_at: Some(chrono_today(&conn)),
        }).unwrap();
        let o = compute_today_overview(&conn).unwrap();
        let ids: Vec<i64> = o.focused.iter().map(|f| f.student.id).collect();
        assert!(!ids.contains(&sid));
    }

    #[test]
    fn overdue_todo_with_past_datetime_is_overdue() {
        // 带具体时间点、时刻已过去的 due_at 应判定为过期,触发自动重点关注。
        let conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "c", "").unwrap();
        let sid = students::create_student(&conn, cid, "带时间生", "").unwrap();
        records::insert_todo(&conn, &records::NewTodo {
            student_id: Some(sid), event_id: None, content: "已过期".into(),
            due_at: Some("2020-01-01 08:00".into()),
        }).unwrap();
        let o = compute_today_overview(&conn).unwrap();
        let hit = o.focused.iter().find(|f| f.student.id == sid);
        assert!(hit.is_some());
        assert!(hit.unwrap().reason.contains("有过期待办"));
    }

    #[test]
    fn overdue_todo_with_future_datetime_is_not_overdue() {
        // 带具体时间点但时刻还没到,不应判定为过期。
        let conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "c", "").unwrap();
        let sid = students::create_student(&conn, cid, "未来时间生", "").unwrap();
        records::insert_todo(&conn, &records::NewTodo {
            student_id: Some(sid), event_id: None, content: "还没到期".into(),
            due_at: Some("2099-01-01 08:00".into()),
        }).unwrap();
        let o = compute_today_overview(&conn).unwrap();
        let ids: Vec<i64> = o.focused.iter().map(|f| f.student.id).collect();
        assert!(!ids.contains(&sid));
    }

    #[test]
    fn today_overview_positive_events_carry_student_name() {
        // 今日页「正向表现」原先只有 student_id,前端展示不出是谁。
        // 已绑定学生的事件要带出姓名;未绑定(候选)的事件 student_name 为空。
        let conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "c", "").unwrap();
        let sid = students::create_student(&conn, cid, "张浩", "").unwrap();
        let rid = records::insert_raw_record(&conn, Some(cid), "text", "r", None, "", "confirmed").unwrap();
        records::insert_event(&conn, &records::NewEvent {
            record_id: rid, student_id: Some(sid), candidate_name: None,
            summary: "主动回答问题".into(), tags: vec![], severity: "low".into(),
            sentiment: "positive".into(), occurred_at: chrono_today(&conn),
        }).unwrap();
        records::insert_event(&conn, &records::NewEvent {
            record_id: rid, student_id: None, candidate_name: Some("未知同学".into()),
            summary: "帮同学捡东西".into(), tags: vec![], severity: "low".into(),
            sentiment: "positive".into(), occurred_at: chrono_today(&conn),
        }).unwrap();

        let o = compute_today_overview(&conn).unwrap();
        assert_eq!(o.positive_today.len(), 2);
        let bound = o.positive_today.iter().find(|p| p.student_id == Some(sid)).unwrap();
        assert_eq!(bound.student_name, Some("张浩".to_string()));
        let unbound = o.positive_today.iter().find(|p| p.student_id.is_none()).unwrap();
        assert_eq!(unbound.student_name, None);
    }

    // ── build_inbox / bind_candidate ────────────────────────────────────

    #[test]
    fn build_inbox_lists_failed_records_and_pending_candidates() {
        let conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "c", "").unwrap();
        // 一条解析失败(inbox)记录
        records::insert_raw_record(&conn, Some(cid), "voice", "没解析出来", None, "doubao", "inbox").unwrap();
        // 一条 pending 候选(挂在另一条 confirmed 记录上)
        let rid = records::insert_raw_record(&conn, Some(cid), "text", "李明妈妈说…", None, "", "confirmed").unwrap();
        records::insert_candidate(&conn, "李明", Some(cid), rid).unwrap();
        let inbox = build_inbox(&conn).unwrap();
        assert_eq!(inbox.records.len(), 1);
        assert_eq!(inbox.candidates.len(), 1);
        assert_eq!(inbox.candidates[0].candidate.name, "李明");
        assert_eq!(inbox.candidates[0].raw_text, "李明妈妈说…");
    }

    // 修「孤儿 pending」:重新解析(inbox→pending)或确认中途放弃后卡在
    // pending 的记录,原文未丢,待整理页要兜底列出,别只看 inbox。
    #[test]
    fn build_inbox_also_lists_orphaned_pending_records() {
        let conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "c", "").unwrap();
        records::insert_raw_record(&conn, Some(cid), "voice", "没解析出来", None, "doubao", "inbox").unwrap();
        records::insert_raw_record(&conn, Some(cid), "voice", "卡在确认中的孤儿", None, "doubao", "pending").unwrap();
        // 已确认/已忽略的不该混进来。
        records::insert_raw_record(&conn, Some(cid), "text", "已确认的", None, "", "confirmed").unwrap();
        records::insert_raw_record(&conn, Some(cid), "text", "已忽略的", None, "", "discarded").unwrap();

        let inbox = build_inbox(&conn).unwrap();
        assert_eq!(inbox.records.len(), 2);
        let statuses: Vec<&str> = inbox.records.iter().map(|r| r.status.as_str()).collect();
        assert!(statuses.contains(&"inbox"));
        assert!(statuses.contains(&"pending"));
        assert!(inbox.records.iter().any(|r| r.raw_text == "卡在确认中的孤儿" && r.status == "pending"));
    }

    #[test]
    fn link_candidate_binds_events_and_marks_linked() {
        let mut conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "c", "").unwrap();
        let sid = students::create_student(&conn, cid, "李明", "").unwrap();
        let rid = records::insert_raw_record(&conn, Some(cid), "text", "r", None, "", "confirmed").unwrap();
        records::insert_event(&conn, &records::NewEvent {
            record_id: rid, student_id: None, candidate_name: Some("李明".into()),
            summary: "家长反馈".into(), tags: vec![], severity: "mid".into(),
            sentiment: "negative".into(), occurred_at: "2026-07-12".into(),
        }).unwrap();
        let candid = records::insert_candidate(&conn, "李明", Some(cid), rid).unwrap();
        bind_candidate(&mut conn, candid, sid).unwrap();
        // 候选转 linked + 事件回填 student_id
        assert!(records::list_candidates_by_status(&conn, "pending").unwrap().is_empty());
        assert_eq!(records::list_events_for_student(&conn, sid).unwrap().len(), 1);
    }

    // ── search + build_summary_user ─────────────────────────────────────

    #[test]
    fn search_spans_students_events_todos_records() {
        let conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "c", "").unwrap();
        let sid = students::create_student(&conn, cid, "张浩", "").unwrap();
        let rid = records::insert_raw_record(&conn, Some(cid), "voice", "张浩没交作业", None, "", "confirmed").unwrap();
        records::insert_event(&conn, &records::NewEvent {
            record_id: rid, student_id: Some(sid), candidate_name: None,
            summary: "没交作业".into(), tags: vec![], severity: "mid".into(),
            sentiment: "negative".into(), occurred_at: "2026-07-12".into(),
        }).unwrap();
        records::insert_todo(&conn, &records::NewTodo { student_id: Some(sid), event_id: None, content: "跟进作业".into(), due_at: None }).unwrap();

        let hits = search(&conn, "作业").unwrap();
        let kinds: Vec<&str> = hits.iter().map(|h| h.kind.as_str()).collect();
        assert!(kinds.contains(&"event") && kinds.contains(&"todo") && kinds.contains(&"record"));
        assert!(search(&conn, "张浩").unwrap().iter().any(|h| h.kind == "student"));
        assert!(search(&conn, "").unwrap().is_empty());
    }

    #[test]
    fn summary_prompt_carries_name_and_events() {
        let ev = crate::store::Event { id: 1, record_id: 1, student_id: Some(1), candidate_name: None, summary: "未交作业".into(), tags: vec![], severity: "mid".into(), sentiment: "negative".into(), occurred_at: "2026-07-12".into() };
        let u = build_summary_user("张浩", &[ev], &[]);
        assert!(u.contains("张浩"));
        assert!(u.contains("未交作业"));
    }

    // ── build_class_dashboard ────────────────────────────────────────────

    #[test]
    fn class_dashboard_active_includes_focused_and_recent_but_not_quiet() {
        let conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "c", "").unwrap();
        // 手动重点关注、无近期事件 —— 仍应出现在「有动态」里。
        let focused_sid = students::create_student(&conn, cid, "重点生", "").unwrap();
        students::set_student_focused(&conn, focused_sid, true).unwrap();
        // 非重点关注,但近 7 天有一条事件 —— 也应出现,且带上事件标签。
        let recent_sid = students::create_student(&conn, cid, "近期生", "").unwrap();
        // 既非重点关注也无近期事件 —— 不应出现在「有动态」里。
        let quiet_sid = students::create_student(&conn, cid, "无动态生", "").unwrap();

        let rid = records::insert_raw_record(&conn, Some(cid), "text", "r", None, "", "confirmed").unwrap();
        records::insert_event(&conn, &records::NewEvent {
            record_id: rid, student_id: Some(recent_sid), candidate_name: None,
            summary: "未交作业".into(), tags: vec!["作业异常".into()], severity: "mid".into(),
            sentiment: "negative".into(), occurred_at: chrono_today(&conn),
        }).unwrap();

        let dto = build_class_dashboard(&conn, cid).unwrap();
        assert_eq!(dto.student_count, 3);
        assert_eq!(dto.roster.len(), 3);
        assert_eq!(dto.focused_count, 1);

        let active_ids: Vec<i64> = dto.active.iter().map(|a| a.student.id).collect();
        assert!(active_ids.contains(&focused_sid));
        assert!(active_ids.contains(&recent_sid));
        assert!(!active_ids.contains(&quiet_sid));
        assert!(dto.active[0].student.focused); // 重点关注排最前
        assert!(dto.available_tags.contains(&"作业异常".to_string()));
    }

    // ── add_event_core(手动记一条,绕开文字/语音→LLM→确认页) ──

    #[test]
    fn add_event_core_persists_event_and_optional_todo() {
        let mut conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "c", "").unwrap();
        let sid = students::create_student(&conn, cid, "手动生", "").unwrap();

        let eid = add_event_core(&mut conn, &ManualEventArgs {
            student_id: sid,
            summary: "上课分心".into(),
            severity: "high".into(),
            sentiment: "negative".into(),
            tags: vec!["专注度".into()],
            occurred_at: "2026-07-10".into(),
            todo: Some(ManualTodoArgs { content: "课后谈话".into(), due_at: Some("2026-07-12".into()) }),
        })
        .unwrap();

        let events = records::list_events_for_student(&conn, sid).unwrap();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].id, eid);
        assert_eq!(events[0].summary, "上课分心");
        assert_eq!(events[0].severity, "high");
        assert_eq!(events[0].sentiment, "negative");
        assert_eq!(events[0].tags, vec!["专注度".to_string()]);
        assert_eq!(events[0].occurred_at, "2026-07-10");
        assert_eq!(events[0].student_id, Some(sid));

        let todos = records::list_todos_for_student(&conn, sid).unwrap();
        assert_eq!(todos.len(), 1);
        assert_eq!(todos[0].event_id, Some(eid));
        assert_eq!(todos[0].content, "课后谈话");
        assert_eq!(todos[0].due_at, Some("2026-07-12".to_string()));
    }

    #[test]
    fn add_event_core_raw_record_is_manual_source_and_confirmed_status() {
        // 手动录入不经解析/确认两步,落库即已确认——待整理页不应把它当成
        // 待处理项。
        let mut conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "c", "").unwrap();
        let sid = students::create_student(&conn, cid, "手动生", "").unwrap();

        let eid = add_event_core(&mut conn, &ManualEventArgs {
            student_id: sid,
            summary: "主动发言".into(),
            severity: "low".into(),
            sentiment: "positive".into(),
            tags: vec![],
            occurred_at: "2026-07-10".into(),
            todo: None,
        })
        .unwrap();

        let ev = records::list_events_for_student(&conn, sid).unwrap().into_iter().find(|e| e.id == eid).unwrap();
        let rec = records::get_raw_record(&conn, ev.record_id).unwrap().unwrap();
        assert_eq!(rec.source, records::SOURCE_MANUAL);
        assert_eq!(rec.status, records::REC_CONFIRMED);
        assert_eq!(rec.raw_text, "主动发言");

        // 待整理页(build_inbox)不应把手动记录当未了结项。
        let inbox = build_inbox(&conn).unwrap();
        assert!(inbox.records.iter().all(|r| r.id != rec.id));
    }

    #[test]
    fn add_event_core_rejects_blank_summary() {
        let mut conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "c", "").unwrap();
        let sid = students::create_student(&conn, cid, "手动生", "").unwrap();

        let err = add_event_core(&mut conn, &ManualEventArgs {
            student_id: sid,
            summary: "   ".into(),
            severity: "mid".into(),
            sentiment: "neutral".into(),
            tags: vec![],
            occurred_at: "2026-07-10".into(),
            todo: None,
        })
        .unwrap_err();
        assert_eq!(err, "摘要不能为空");
        assert!(records::list_events_for_student(&conn, sid).unwrap().is_empty());
    }

    #[test]
    fn add_event_core_falls_back_invalid_severity_and_sentiment() {
        let mut conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "c", "").unwrap();
        let sid = students::create_student(&conn, cid, "手动生", "").unwrap();

        let eid = add_event_core(&mut conn, &ManualEventArgs {
            student_id: sid,
            summary: "记一条".into(),
            severity: "urgent".into(), // 不在受控词表内
            sentiment: "sad".into(),   // 不在受控词表内
            tags: vec![],
            occurred_at: "2026-07-10".into(),
            todo: None,
        })
        .unwrap();

        let ev = records::list_events_for_student(&conn, sid).unwrap().into_iter().find(|e| e.id == eid).unwrap();
        assert_eq!(ev.severity, "mid");
        assert_eq!(ev.sentiment, "neutral");
    }

    #[test]
    fn add_event_core_defaults_occurred_at_to_today_when_blank() {
        let mut conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "c", "").unwrap();
        let sid = students::create_student(&conn, cid, "手动生", "").unwrap();
        let today = chrono_today(&conn);

        let eid = add_event_core(&mut conn, &ManualEventArgs {
            student_id: sid,
            summary: "记一条".into(),
            severity: "mid".into(),
            sentiment: "neutral".into(),
            tags: vec![],
            occurred_at: "  ".into(),
            todo: None,
        })
        .unwrap();

        let ev = records::list_events_for_student(&conn, sid).unwrap().into_iter().find(|e| e.id == eid).unwrap();
        assert_eq!(ev.occurred_at, today);
    }

    #[test]
    fn add_event_core_skips_todo_with_blank_content() {
        // 同 pipeline::confirm 的既有行为:待办内容 trim 后为空则不落库
        // (前端「+ 加待办」建了空壳又没填时的兜底)。
        let mut conn = open_in_memory().unwrap();
        let cid = classes::create_class(&conn, "c", "").unwrap();
        let sid = students::create_student(&conn, cid, "手动生", "").unwrap();

        add_event_core(&mut conn, &ManualEventArgs {
            student_id: sid,
            summary: "记一条".into(),
            severity: "mid".into(),
            sentiment: "neutral".into(),
            tags: vec![],
            occurred_at: "2026-07-10".into(),
            todo: Some(ManualTodoArgs { content: "   ".into(), due_at: None }),
        })
        .unwrap();

        assert!(records::list_todos_for_student(&conn, sid).unwrap().is_empty());
    }
}
