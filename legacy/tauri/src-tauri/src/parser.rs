//! AI 解析 pipeline。本文件的 [`parse_llm_json`] 是「LLM 输出健壮性」
//! 这条最高优先风险的落点:真实模型会返回代码围栏、前后缀噪声、越界枚举、
//! 缺字段。策略:提取最外层花括号 → serde 解析 → 结构校验(person_ref/summary
//! 必填,否则结构级失败 → 上游重试)→ 枚举兜底(severity→mid、sentiment→
//! neutral)→ occurred_at 缺失**或格式非法(非合法 YYYY-MM-DD 日历日期)**
//! 一律回落 today(即「日期解析失败 → occurred_at 默认取记录时间」)。

use crate::llm::{LlmClient, LlmParams};
use async_trait::async_trait;
use serde::{Deserialize, Serialize};

pub const SEVERITIES: [&str; 3] = ["low", "mid", "high"];
pub const SENTIMENTS: [&str; 3] = ["positive", "negative", "neutral"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ParsedTodo {
    pub content: String,
    pub due_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ParsedEvent {
    pub person_ref: String,
    pub summary: String,
    pub tags: Vec<String>,
    pub severity: String,
    pub sentiment: String,
    pub occurred_at: String,
    pub todo: Option<ParsedTodo>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ParseOutput {
    pub events: Vec<ParsedEvent>,
    pub unknown_persons: Vec<String>,
}

/// 从可能含围栏/前后缀文字的原始输出里抠出最外层 `{...}`。
fn extract_json(raw: &str) -> Option<&str> {
    let start = raw.find('{')?;
    let end = raw.rfind('}')?;
    (end >= start).then(|| &raw[start..=end])
}

fn coerce_enum(v: Option<&str>, allowed: &[&str], default: &str) -> String {
    match v {
        Some(s) if allowed.contains(&s) => s.to_string(),
        _ => default.to_string(),
    }
}

fn string_array(v: Option<&serde_json::Value>) -> Vec<String> {
    v.and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|t| t.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

/// 校验 `s` 是否为合法的 `YYYY-MM-DD` 日历日期(不仅仅是格式匹配,还核对
/// 月份 1-12、日期落在该月天数内、闰年 2 月按闰年规则取 29)。刻意不引入
/// chrono——Cargo.toml 未依赖它,为这一处校验新增依赖不划算,手写校验足够
/// 轻量且无需处理时区/日历库的额外复杂度。
fn is_valid_iso_date(s: &str) -> bool {
    let bytes = s.as_bytes();
    if bytes.len() != 10 {
        return false;
    }
    if bytes[4] != b'-' || bytes[7] != b'-' {
        return false;
    }
    let is_digits = |part: &str| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit());
    let (y, m, d) = (&s[0..4], &s[5..7], &s[8..10]);
    if !is_digits(y) || !is_digits(m) || !is_digits(d) {
        return false;
    }
    let year: i32 = match y.parse() {
        Ok(v) => v,
        Err(_) => return false,
    };
    let month: u32 = match m.parse() {
        Ok(v) => v,
        Err(_) => return false,
    };
    let day: u32 = match d.parse() {
        Ok(v) => v,
        Err(_) => return false,
    };
    if !(1..=12).contains(&month) {
        return false;
    }
    let is_leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
    let days_in_month = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if is_leap {
                29
            } else {
                28
            }
        }
        _ => unreachable!(),
    };
    (1..=days_in_month).contains(&day)
}

/// 取值、去空白、校验为合法 ISO 日期;失败(缺失/空白/格式不对/日历不合法)
/// 则回落调用方传入的 `fallback`。只给 `occurred_at` 用(日期解析失败 →
/// occurred_at 默认取记录时间)——`occurred_at` 固定仅日期,不像 `due_at`
/// 那样可能带具体时间点(见 [`is_valid_due`]/[`parse_todo`])。
fn valid_date_or(v: Option<&serde_json::Value>, fallback: &str) -> String {
    v.and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty() && is_valid_iso_date(s))
        .unwrap_or(fallback)
        .to_string()
}

/// 校验 `s` 是否为合法的待办截止时刻(截止日支持具体时间点,
/// 好让以后系统能"到点提醒",而不仅仅是"到那天提醒")——接受两种形态:
/// - `YYYY-MM-DD`(仅日期,向后兼容旧值/未提及具体时间的场景),直接复用
///   [`is_valid_iso_date`];
/// - `YYYY-MM-DD HH:MM`(日期 + 24 小时制时刻),日期部分同样过
///   [`is_valid_iso_date`],额外校验小时 0-23、分钟 0-59。
///
/// 两种之外的任何形态(长度不对/分隔符不对/时刻越界)都判非法——调用方
/// ([`parse_todo`])对非法值的处理是丢弃成 `None`,不是回落到某个默认值
/// (截止日是可选字段,"没给出" 比 "给一个瞎凑的时间" 更安全)。
fn is_valid_due(s: &str) -> bool {
    if s.len() == 10 {
        return is_valid_iso_date(s);
    }
    if s.len() != 16 || s.as_bytes()[10] != b' ' || s.as_bytes()[13] != b':' {
        return false;
    }
    if !is_valid_iso_date(&s[0..10]) {
        return false;
    }
    let is_digits = |part: &str| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit());
    let (hh, mm) = (&s[11..13], &s[14..16]);
    if !is_digits(hh) || !is_digits(mm) {
        return false;
    }
    let hour: u32 = match hh.parse() {
        Ok(v) => v,
        Err(_) => return false,
    };
    let minute: u32 = match mm.parse() {
        Ok(v) => v,
        Err(_) => return false,
    };
    hour <= 23 && minute <= 59
}

fn parse_todo(v: &serde_json::Value) -> Option<ParsedTodo> {
    let content = v.get("content").and_then(|c| c.as_str()).unwrap_or("").trim();
    if content.is_empty() {
        return None;
    }
    // due_at 是 Option<String>:值缺失本就合法(无截止日期),但若给出了一个
    // 无法解析成 [`is_valid_due`] 认可形态的脏字符串,不能把它原样放进结构里
    // ——与其像 occurred_at 那样兜底成 today(会把「未设置截止日期」和「今天
    // 截止」混为一谈),这里选择丢弃成 None,更贴合 due_at 本身可选字段的
    // 语义。
    let due_at = v
        .get("due_at")
        .and_then(|d| d.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty() && is_valid_due(s))
        .map(str::to_string);
    Some(ParsedTodo {
        content: content.to_string(),
        due_at,
    })
}

pub fn parse_llm_json(raw: &str, today: &str) -> Result<ParseOutput, String> {
    let json_str = extract_json(raw).ok_or_else(|| "输出中未找到 JSON 对象".to_string())?;
    let val: serde_json::Value =
        serde_json::from_str(json_str).map_err(|e| format!("JSON 解析失败: {e}"))?;
    let events_val = val
        .get("events")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "缺少 events 数组".to_string())?;

    let mut events = Vec::with_capacity(events_val.len());
    for (i, ev) in events_val.iter().enumerate() {
        let person_ref = ev.get("person_ref").and_then(|v| v.as_str()).unwrap_or("").trim();
        let summary = ev.get("summary").and_then(|v| v.as_str()).unwrap_or("").trim();
        if person_ref.is_empty() {
            return Err(format!("events[{i}] 缺 person_ref"));
        }
        if summary.is_empty() {
            return Err(format!("events[{i}] 缺 summary"));
        }
        let occurred_at = valid_date_or(ev.get("occurred_at"), today);
        events.push(ParsedEvent {
            person_ref: person_ref.to_string(),
            summary: summary.to_string(),
            tags: string_array(ev.get("tags")),
            severity: coerce_enum(ev.get("severity").and_then(|v| v.as_str()), &SEVERITIES, "mid"),
            sentiment: coerce_enum(
                ev.get("sentiment").and_then(|v| v.as_str()),
                &SENTIMENTS,
                "neutral",
            ),
            occurred_at,
            todo: ev.get("todo").and_then(parse_todo),
        });
    }
    Ok(ParseOutput {
        events,
        unknown_persons: string_array(val.get("unknown_persons")),
    })
}

/// few-shot(4 条:负面+带时间点待办 / 正向 / 家长转述 / 负面+仅日期待办)。
/// person_ref 一律回填原话称呼,**不查名单、不做绑定**——绑定是 matcher
/// 的职责(职责切分铁律)。示例1/示例4 分别演示 `todo.due_at` 的两种
/// 合法形态:原话提到具体时间点 → 带 `HH:MM`;只提到哪天 →
/// 仅日期,不臆造时间。
const FEW_SHOT: &str = r#"示例1
输入:今天张浩又没交作业,提醒他明天下午三点前补上
输出:{"events":[{"person_ref":"张浩","summary":"未交作业","tags":["作业"],"severity":"mid","sentiment":"negative","occurred_at":"今天","todo":{"content":"提醒张浩补交作业","due_at":"明天 15:00"}}],"unknown_persons":[]}
示例2
输入:王一诺今天课上主动回答了两次,很积极
输出:{"events":[{"person_ref":"王一诺","summary":"课上主动回答2次","tags":["课堂参与"],"severity":"low","sentiment":"positive","occurred_at":"今天"}],"unknown_persons":[]}
示例3
输入:李明妈妈说孩子最近不太想学英语
输出:{"events":[{"person_ref":"李明妈妈","summary":"家长反馈:最近学习意愿下降","tags":["家长沟通","学习态度"],"severity":"mid","sentiment":"negative","occurred_at":"今天"}],"unknown_persons":[]}
示例4
输入:王芳今天忘带课本,提醒她这周五之前把课本带来
输出:{"events":[{"person_ref":"王芳","summary":"忘带课本","tags":["纪律"],"severity":"low","sentiment":"negative","occurred_at":"今天","todo":{"content":"提醒王芳带课本","due_at":"本周五"}}],"unknown_persons":[]}"#;

/// 组装 system prompt。`template_body` 是用户在设置→AI 整理里单选启用的模板
/// 正文(可编辑);其余(日期换算规则 / 名单 / 输出 Schema / few-shot)由系统
/// 自动附加,不受模板编辑影响(模板改坏不致解析失败)。
pub fn build_system_prompt(template_body: &str, roster: &[String], today: &str) -> String {
    let roster_line = if roster.is_empty() {
        "(当前没有可用名单,如实提取原话中的称呼即可)".to_string()
    } else {
        roster.join("、")
    };
    format!(
        r#"{template_body}

今天的日期是 {today}。凡出现「今天/明天/昨天/周一」等相对时间,请据此换算为 ISO 日期(YYYY-MM-DD)写进 occurred_at——occurred_at 只需要日期,不要带时间。

todo.due_at 同样先换算成日期;如果原话里进一步提到了具体的时间点(如「明天下午三点」「晚上9点」),请把时间也换算进去,输出 "YYYY-MM-DD HH:MM"(24 小时制,如「明天下午三点」→ 次日 "YYYY-MM-DD 15:00","晚上9点" → 21:00);原话没提具体时间、只说了哪天时,due_at 只给日期 "YYYY-MM-DD",不要臆造一个时间点。

当前班级名单(仅供你理解原话可能提到谁,但**不要**替老师决定绑定到哪个学生——只如实把原话里的称呼回填到 person_ref):
{roster_line}

请只输出一个 JSON 对象,不要输出任何解释性文字或 markdown 围栏。结构:
{{
  "events": [
    {{
      "person_ref": "原话中提到的人物称呼(如 张浩 / 一诺妈妈)",
      "summary": "一句话事件摘要",
      "tags": ["主题标签,见下方受控词表"],
      "severity": "low | mid | high",
      "sentiment": "positive | negative | neutral",
      "occurred_at": "YYYY-MM-DD",
      "todo": {{ "content": "待办内容", "due_at": "YYYY-MM-DD,提到具体时间点则为 YYYY-MM-DD HH:MM" }}
    }}
  ],
  "unknown_persons": ["无法判断归属的人物称呼"]
}}
没有跟进事项时省略 todo 字段。

tags 只标「主题维度」,请从下列受控标签中选取(可多选);事件的好坏由 sentiment 表达、轻重由 severity 表达,**不要把好坏写进标签**(例如统一用「作业」,而不是「作业异常」「作业优秀」)。都不贴切时用「其他」。受控标签:
作业、课堂参与、专注度、知识掌握、学习态度、情绪状态、纪律、同伴关系、家长沟通、出勤、其他

{FEW_SHOT}"#
    )
}

/// 抽象一次 chat 补全:真实实现是 [`LlmClient`],单测用 fake 驱动 [`run_parse`]
/// 的重试分支(整条解析 pipeline 全程可脱离网络单测)。
#[async_trait]
pub trait ChatCompletion: Send + Sync {
    async fn complete(
        &self,
        system: &str,
        user: &str,
        params: &LlmParams,
    ) -> Result<String, String>;
}

#[async_trait]
impl ChatCompletion for LlmClient {
    async fn complete(
        &self,
        system: &str,
        user: &str,
        params: &LlmParams,
    ) -> Result<String, String> {
        self.chat(system, user, params).await
    }
}

/// [`run_parse`] 失败详情(命令层据此把 raw_record 转「待整理」并记录原因)。
#[derive(Debug, Clone)]
pub struct ParseFailure {
    pub attempts: u32,
    pub last_error: String,
}

/// chat → [`parse_llm_json`];失败(网络错 / 结构级 JSON 失败)带上错误信息
/// 重试 **恰好 1 次**;仍失败返回 [`ParseFailure`](即「Schema 校验失败 → 带
/// 错误信息重试 1 次 → 再失败进待整理」)。第二轮在 user 末尾追加上一轮错误
/// 提示模型修正;网络错误同样只重试 1 次(不额外放大调用次数)。
pub async fn run_parse(
    model: &dyn ChatCompletion,
    params: &LlmParams,
    system: &str,
    user: &str,
    today: &str,
) -> Result<ParseOutput, ParseFailure> {
    let mut last_error = String::new();
    for attempt in 1..=2u32 {
        let user_msg = if attempt == 1 {
            user.to_string()
        } else {
            format!("{user}\n\n[上一轮输出无法解析:{last_error}。请严格只输出合法 JSON,不要任何解释或围栏。]")
        };
        match model.complete(system, &user_msg, params).await {
            Ok(raw) => match parse_llm_json(&raw, today) {
                Ok(out) => return Ok(out),
                Err(e) => last_error = e,
            },
            Err(e) => last_error = e,
        }
    }
    Err(ParseFailure {
        attempts: 2,
        last_error,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const TODAY: &str = "2026-07-12";

    #[test]
    fn parses_clean_json() {
        let raw = r#"{"events":[{"person_ref":"张浩","summary":"未交作业","tags":["作业异常"],"severity":"mid","sentiment":"negative","occurred_at":"2026-07-11","todo":{"content":"跟进","due_at":"2026-07-13"}}],"unknown_persons":["李明"]}"#;
        let out = parse_llm_json(raw, TODAY).unwrap();
        assert_eq!(out.events.len(), 1);
        assert_eq!(out.events[0].person_ref, "张浩");
        assert_eq!(out.events[0].tags, vec!["作业异常".to_string()]);
        assert_eq!(out.events[0].todo.as_ref().unwrap().content, "跟进");
        assert_eq!(out.unknown_persons, vec!["李明".to_string()]);
    }

    #[test]
    fn strips_markdown_fence_and_leading_prose() {
        let raw = "好的,整理如下:\n```json\n{\"events\":[{\"person_ref\":\"王一诺\",\"summary\":\"主动回答\"}]}\n```\n希望有用。";
        let out = parse_llm_json(raw, TODAY).unwrap();
        assert_eq!(out.events[0].person_ref, "王一诺");
    }

    #[test]
    fn coerces_unknown_enums_to_defaults() {
        let raw = r#"{"events":[{"person_ref":"a","summary":"s","severity":"critical","sentiment":"angry"}]}"#;
        let out = parse_llm_json(raw, TODAY).unwrap();
        assert_eq!(out.events[0].severity, "mid"); // 越界 → mid
        assert_eq!(out.events[0].sentiment, "neutral"); // 越界 → neutral
    }

    #[test]
    fn missing_occurred_at_falls_back_to_today() {
        let raw = r#"{"events":[{"person_ref":"a","summary":"s"}]}"#;
        let out = parse_llm_json(raw, TODAY).unwrap();
        assert_eq!(out.events[0].occurred_at, TODAY);
    }

    // ── occurred_at 非法值(非缺失)也须回落 today ──

    #[test]
    fn malformed_occurred_at_out_of_range_falls_back_to_today() {
        let raw = r#"{"events":[{"person_ref":"a","summary":"s","occurred_at":"2026-13-99"}]}"#;
        let out = parse_llm_json(raw, TODAY).unwrap();
        assert_eq!(out.events[0].occurred_at, TODAY);
    }

    #[test]
    fn malformed_occurred_at_non_date_string_falls_back_to_today() {
        let raw = r#"{"events":[{"person_ref":"a","summary":"s","occurred_at":"not-a-real-date"}]}"#;
        let out = parse_llm_json(raw, TODAY).unwrap();
        assert_eq!(out.events[0].occurred_at, TODAY);
    }

    #[test]
    fn malformed_occurred_at_relative_chinese_word_falls_back_to_today() {
        // 模型偶尔不做换算、直接回填相对时间词——不是合法 ISO 日期,须回落。
        let raw = r#"{"events":[{"person_ref":"a","summary":"s","occurred_at":"最近"}]}"#;
        let out = parse_llm_json(raw, TODAY).unwrap();
        assert_eq!(out.events[0].occurred_at, TODAY);
    }

    #[test]
    fn valid_occurred_at_is_preserved_unchanged() {
        let raw = r#"{"events":[{"person_ref":"a","summary":"s","occurred_at":"2026-03-15"}]}"#;
        let out = parse_llm_json(raw, TODAY).unwrap();
        assert_eq!(out.events[0].occurred_at, "2026-03-15");
    }

    #[test]
    fn malformed_due_at_is_dropped_to_none() {
        // due_at 是 Option<String>:非法值不比照 occurred_at 兜底 today(那会把
        // 「没有截止日期」误报成「今天截止」),而是丢弃成 None。
        let raw = r#"{"events":[{"person_ref":"a","summary":"s","todo":{"content":"c","due_at":"2026-02-30"}}]}"#;
        let out = parse_llm_json(raw, TODAY).unwrap();
        assert!(out.events[0].todo.as_ref().unwrap().due_at.is_none());
    }

    #[test]
    fn valid_due_at_is_preserved_unchanged() {
        let raw = r#"{"events":[{"person_ref":"a","summary":"s","todo":{"content":"c","due_at":"2026-08-01"}}]}"#;
        let out = parse_llm_json(raw, TODAY).unwrap();
        assert_eq!(
            out.events[0].todo.as_ref().unwrap().due_at.as_deref(),
            Some("2026-08-01")
        );
    }

    // ── due_at 支持 `YYYY-MM-DD HH:MM`(截止日带具体时间点) ──

    #[test]
    fn is_valid_due_accepts_date_only_and_valid_datetime_but_rejects_bad_shapes() {
        assert!(is_valid_due("2026-08-01"));
        assert!(is_valid_due("2026-08-01 00:00"));
        assert!(is_valid_due("2026-08-01 23:59"));
        assert!(!is_valid_due("2026-08-01 24:00")); // 小时越界
        assert!(!is_valid_due("2026-08-01 23:60")); // 分钟越界
        assert!(!is_valid_due("2026-08-01T15:00")); // 分隔符不对(T 代替空格)
        assert!(!is_valid_due("2026-08-01 9:00")); // 小时必须两位数字
        assert!(!is_valid_due("2026-02-30 09:00")); // 日期部分本身不合法
        assert!(!is_valid_due(""));
        assert!(!is_valid_due("not-a-date"));
    }

    #[test]
    fn due_at_with_valid_time_is_preserved_unchanged() {
        let raw = r#"{"events":[{"person_ref":"a","summary":"s","todo":{"content":"c","due_at":"2026-08-01 15:00"}}]}"#;
        let out = parse_llm_json(raw, TODAY).unwrap();
        assert_eq!(
            out.events[0].todo.as_ref().unwrap().due_at.as_deref(),
            Some("2026-08-01 15:00")
        );
    }

    #[test]
    fn due_at_with_out_of_range_hour_or_minute_is_dropped_to_none() {
        let raw_hour = r#"{"events":[{"person_ref":"a","summary":"s","todo":{"content":"c","due_at":"2026-08-01 24:00"}}]}"#;
        assert!(parse_llm_json(raw_hour, TODAY)
            .unwrap()
            .events[0]
            .todo
            .as_ref()
            .unwrap()
            .due_at
            .is_none());

        let raw_minute = r#"{"events":[{"person_ref":"a","summary":"s","todo":{"content":"c","due_at":"2026-08-01 15:60"}}]}"#;
        assert!(parse_llm_json(raw_minute, TODAY)
            .unwrap()
            .events[0]
            .todo
            .as_ref()
            .unwrap()
            .due_at
            .is_none());
    }

    #[test]
    fn due_at_with_malformed_time_separator_is_dropped_to_none() {
        // 分隔符不对(`T` 代替空格,或缺冒号)一律判非法——不做宽松纠错,
        // 与 occurred_at 那套"只信 YYYY-MM-DD 精确格式"的保守风格一致。
        let raw = r#"{"events":[{"person_ref":"a","summary":"s","todo":{"content":"c","due_at":"2026-08-01T15:00"}}]}"#;
        let out = parse_llm_json(raw, TODAY).unwrap();
        assert!(out.events[0].todo.as_ref().unwrap().due_at.is_none());
    }

    #[test]
    fn due_at_with_invalid_calendar_date_and_time_is_dropped_to_none() {
        // 日期部分本身不合法(2 月 30 号)时,即便时间部分格式对,也整体判非法。
        let raw = r#"{"events":[{"person_ref":"a","summary":"s","todo":{"content":"c","due_at":"2026-02-30 09:00"}}]}"#;
        let out = parse_llm_json(raw, TODAY).unwrap();
        assert!(out.events[0].todo.as_ref().unwrap().due_at.is_none());
    }

    #[test]
    fn occurred_at_ignores_time_suffix_and_falls_back_to_today() {
        // occurred_at 固定仅日期,给一个带时间后缀的值
        // 应视为非法 ISO 日期整体回落 today,而不是被 due_at 那条更宽松的
        // 校验放过。
        let raw = r#"{"events":[{"person_ref":"a","summary":"s","occurred_at":"2026-08-01 15:00"}]}"#;
        let out = parse_llm_json(raw, TODAY).unwrap();
        assert_eq!(out.events[0].occurred_at, TODAY);
    }

    #[test]
    fn empty_todo_content_is_dropped() {
        let raw = r#"{"events":[{"person_ref":"a","summary":"s","todo":{"content":"  "}}]}"#;
        let out = parse_llm_json(raw, TODAY).unwrap();
        assert!(out.events[0].todo.is_none());
    }

    #[test]
    fn missing_person_ref_or_summary_is_structural_error() {
        assert!(parse_llm_json(r#"{"events":[{"summary":"s"}]}"#, TODAY).is_err());
        assert!(parse_llm_json(r#"{"events":[{"person_ref":"a"}]}"#, TODAY).is_err());
    }

    #[test]
    fn no_json_or_bad_json_is_error() {
        assert!(parse_llm_json("模型今天不想干活", TODAY).is_err());
        assert!(parse_llm_json("{events: not valid json", TODAY).is_err());
        assert!(parse_llm_json(r#"{"foo":1}"#, TODAY).is_err()); // 缺 events 数组
    }

    #[test]
    fn system_prompt_includes_template_roster_date_and_schema() {
        let p = build_system_prompt("你是学情助手", &["张浩".into(), "王一诺".into()], TODAY);
        assert!(p.contains("你是学情助手"));
        assert!(p.contains(TODAY));
        assert!(p.contains("张浩") && p.contains("王一诺"));
        assert!(p.contains("person_ref"));
        assert!(p.contains("unknown_persons"));
        assert!(p.contains("示例1")); // few-shot 就位
    }

    #[test]
    fn empty_roster_has_fallback_hint() {
        let p = build_system_prompt("t", &[], TODAY);
        assert!(p.contains("没有可用名单"));
    }

    // ── schema-drift 守护 ──
    // build_system_prompt 里手写的输出 schema 和 ParsedEvent/ParsedTodo/
    // ParseOutput 的真实字段、SEVERITIES/SENTIMENTS 的真实枚举值,两边完全靠
    // 人肉保持同步——没有任何编译期约束。这条测试把「prompt 里出现的字段名/
    // 枚举值字面量」钉死断言,一旦以后有人重命名了某个字段/枚举值却忘记
    // 同步改 prompt(反之亦然),这里就会失败,而不是等到真实模型联调才发现
    // 「LLM 严格照 schema 输出,但字段名对不上结构体」的静默漂移。
    // 受限于 Rust 没有运行时反射,做不到「自动读取结构体字段名」的完整方案,
    // 这里是刻意选择的轻量 contains 断言下限。
    #[test]
    fn system_prompt_schema_stays_in_sync_with_parser_structs() {
        let p = build_system_prompt("t", &["张浩".into()], TODAY);

        // ParsedEvent 字段
        assert!(p.contains("person_ref"));
        assert!(p.contains("summary"));
        assert!(p.contains("tags"));
        assert!(p.contains("severity"));
        assert!(p.contains("occurred_at"));
        assert!(p.contains("todo"));
        // ParsedTodo 字段
        assert!(p.contains("content"));
        assert!(p.contains("due_at"));
        // ParseOutput 字段
        assert!(p.contains("unknown_persons"));

        // SEVERITIES / SENTIMENTS 的每个枚举值都必须原样出现在 prompt 里,
        // 否则模型不知道这个取值是合法的。
        for s in SEVERITIES {
            assert!(p.contains(s), "prompt 缺少 severity 枚举值 {s}");
        }
        for s in SENTIMENTS {
            assert!(p.contains(s), "prompt 缺少 sentiment 枚举值 {s}");
        }
    }

    // ── run_parse:trait-mock 驱动重试分支(全程脱离网络)──
    use crate::llm::LlmParams;
    use async_trait::async_trait;

    struct FakeModel {
        queue: std::sync::Mutex<Vec<Result<String, String>>>,
        calls: std::sync::atomic::AtomicU32,
    }
    impl FakeModel {
        fn new(responses: Vec<Result<String, String>>) -> Self {
            Self {
                queue: std::sync::Mutex::new(responses),
                calls: std::sync::atomic::AtomicU32::new(0),
            }
        }
    }
    #[async_trait]
    impl ChatCompletion for FakeModel {
        async fn complete(&self, _s: &str, _u: &str, _p: &LlmParams) -> Result<String, String> {
            self.calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            self.queue.lock().unwrap().remove(0)
        }
    }

    const GOOD: &str = r#"{"events":[{"person_ref":"张浩","summary":"未交作业"}]}"#;

    #[tokio::test]
    async fn first_attempt_success_calls_once() {
        let m = FakeModel::new(vec![Ok(GOOD.into())]);
        let out = run_parse(&m, &LlmParams::default(), "sys", "user", TODAY)
            .await
            .unwrap();
        assert_eq!(out.events.len(), 1);
        assert_eq!(m.calls.load(std::sync::atomic::Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn bad_then_good_retries_once_and_succeeds() {
        let m = FakeModel::new(vec![Ok("模型今天摆烂".into()), Ok(GOOD.into())]);
        let out = run_parse(&m, &LlmParams::default(), "sys", "user", TODAY)
            .await
            .unwrap();
        assert_eq!(out.events.len(), 1);
        assert_eq!(m.calls.load(std::sync::atomic::Ordering::SeqCst), 2); // 恰好重试 1 次
    }

    #[tokio::test]
    async fn network_error_then_good_succeeds() {
        let m = FakeModel::new(vec![Err("连接失败 · timeout".into()), Ok(GOOD.into())]);
        assert!(run_parse(&m, &LlmParams::default(), "sys", "user", TODAY)
            .await
            .is_ok());
    }

    #[tokio::test]
    async fn both_attempts_fail_returns_failure() {
        let m = FakeModel::new(vec![Ok("坏".into()), Ok("还是坏".into())]);
        let err = run_parse(&m, &LlmParams::default(), "sys", "user", TODAY)
            .await
            .unwrap_err();
        assert_eq!(err.attempts, 2);
        assert!(!err.last_error.is_empty());
        assert_eq!(m.calls.load(std::sync::atomic::Ordering::SeqCst), 2); // 不无限重试
    }

    #[tokio::test]
    async fn transport_error_both_attempts_returns_failure() {
        let m = FakeModel::new(vec![
            Err("连接失败 · timeout".into()),
            Err("连接失败 · refused".into()),
        ]);
        let err = run_parse(&m, &LlmParams::default(), "sys", "user", TODAY)
            .await
            .unwrap_err();
        assert_eq!(err.attempts, 2);
        assert!(err.last_error.contains("连接失败"));
        assert_eq!(m.calls.load(std::sync::atomic::Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn empty_events_is_success() {
        let m = FakeModel::new(vec![Ok(r#"{"events":[]}"#.into())]);
        let out = run_parse(&m, &LlmParams::default(), "sys", "user", TODAY)
            .await
            .unwrap();
        assert!(out.events.is_empty());
        assert_eq!(m.calls.load(std::sync::atomic::Ordering::SeqCst), 1);
    }
}
