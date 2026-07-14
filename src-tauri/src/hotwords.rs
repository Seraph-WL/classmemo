//! 热词库:分组管理(设置→热词库 tab)+ 注入 ASR 引擎(`session::start_recording`)。
//!
//! 数据模型 `HotwordGroup` 落在 `AppConfig::hotword_groups`(见 `config.rs`)。
//! 本模块只放纯函数(分词 / 过滤),便于单测且不依赖 Tauri——`save_hotword_groups`
//! 命令(校验 + 落盘 + 广播)留在 `lib.rs`,与其它 `save_*` 命令的既有分工一致。
//!
//! 分词规则 pixel-copy 自设计原型的
//! `commitWords`(其正则 `/[,,、;;\/\s]+/`——注意里面两个逗号、两个分号都是
//! 半角 ASCII 重复字符,不是半角+全角两种;实际唯一分隔符集合是:空格类
//! (`\s`)/半角逗号(`,`)/顿号(`、`)/半角分号(`;`)/斜杠(`/`)这 5 类)。
//! `src/lib/hotwords.ts` 的 `splitWords` 必须与这里的 [`split_words`] 保持
//! 同一套分隔符——两侧各自维护一份实现(不是共享代码),靠双边单测锁住行为
//! 一致,而不是靠导入同一份源码(Rust/TS 没有共享运行时)。

use serde::{Deserialize, Serialize};

/// 一个热词组。
///
/// `readonly`:预留给「班级名单自动组」——按设计稿 #st-hot 顶部那张
/// "三年级英语 2 班 · 名单热词"卡片,班级功能上线后会自动产出
/// `readonly: true` 的组(自动生成的学生姓名/别名表,只能启停、不能删组也
/// 不能编辑词表)。当前没有班级功能,因此没有任何 seed/运行时代码会产出
/// `readonly: true` 的组;`HotwordsTab.tsx` 已经按这个字段做了防御性分支
/// (隐藏删除按钮/词×删除/输入框),届时班级功能直接喂 `readonly: true` 的组
/// 进 `hotword_groups` 即可接上,不需要再改 UI。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct HotwordGroup {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub words: Vec<String>,
    pub readonly: bool,
}

impl Default for HotwordGroup {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            enabled: true,
            words: Vec::new(),
            readonly: false,
        }
    }
}

/// 两个种子热词组(`AppConfig::default()` 用它给新用户/旧 config.json 补齐
/// `hotword_groups`)。词表逐字抄自设计稿 `#st-hot` 的「学科词汇」/「课堂用语」
/// 两张卡片的 `.hot-words` 内容,固定 id 以便未来迁移脚本按 id 识别这两个
/// 出厂种子组(区别于用户自建组的 uuid id)。
pub fn seed_groups() -> Vec<HotwordGroup> {
    vec![
        HotwordGroup {
            id: "seed-subject".into(),
            name: "学科词汇".into(),
            enabled: true,
            words: ["自然拼读", "绘本", "开麦", "连麦", "跟读", "打卡"]
                .into_iter()
                .map(String::from)
                .collect(),
            readonly: false,
        },
        HotwordGroup {
            id: "seed-classroom".into(),
            name: "课堂用语".into(),
            enabled: true,
            words: ["老师", "家长群", "学习报告"]
                .into_iter()
                .map(String::from)
                .collect(),
            readonly: false,
        },
    ]
}

/// 分隔符判定:空格类 / 半角逗号 / 顿号 / 半角分号 / 斜杠(见模块顶部文档)。
fn is_word_delim(c: char) -> bool {
    c.is_whitespace() || matches!(c, ',' | '、' | ';' | '/')
}

/// 分词:按 [`is_word_delim`] 切分,逐词 `trim`,丢弃空词,按首次出现顺序去重。
///
/// 必须与 `src/lib/hotwords.ts` 的 `splitWords` 同规则(见模块顶部文档);用于
/// 「新建词组」批量粘贴 / Enter 一次性 flush 整个输入框的场景(边输入边按
/// 分隔符提交、保留未完成尾段的交互态是纯前端职责,不在这里——见
/// `src/lib/hotwords.ts` 的 `commitFromInput`)。
pub fn split_words(input: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for raw in input.split(is_word_delim) {
        let w = raw.trim();
        if w.is_empty() {
            continue;
        }
        if !out.iter().any(|existing| existing == w) {
            out.push(w.to_string());
        }
    }
    out
}

/// 注入 ASR 前的过滤:只收启用组,按组数组顺序展开词表,整体按首次出现顺序
/// 去重(同一词出现在多个启用组里只保留第一次出现的位置)。
///
/// 结果直接喂给 [`crate::asr::AsrEngine::stream`] 的 `hotwords: Vec<String>`
/// (见 `session::start_recording`):豆包走 `corpus.context`
/// (`asr/doubao.rs` 的 `build_api_request_body`),Zipformer/FunASR-Nano/
/// Qwen3-ASR 走本地 boosting 管线(`asr/local.rs` 的
/// `build_online_hotwords_buf` / `build_funasr_hotwords`);SenseVoice 不支持
/// 热词增强,但接口层不需要特判——它的 `LocalAsr::stream` 实现本就不消费这个
/// 参数,喂给它只是被忽略,不会报错。
pub fn collect_enabled_words(groups: &[HotwordGroup]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for g in groups.iter().filter(|g| g.enabled) {
        for w in &g.words {
            let w = w.trim();
            if w.is_empty() {
                continue;
            }
            if !out.iter().any(|existing| existing == w) {
                out.push(w.to_string());
            }
        }
    }
    out
}

/// 引擎是否原生支持热词增强,镜像前端 `src/lib/engineCaps.ts` 的 `CAPS`
/// 矩阵(热词库那一列)。当前矩阵里只有 SenseVoice 不支持;未知引擎取值
/// 兜底按"支持"处理,避免拼错的引擎取值被误判成"不支持"而多打一次不必要
/// 的 LLM 兜底纠错请求。供 [`should_correct_hotwords`] 的调用方判断
/// `hotword_llm_mode` 的 `auto` 分支用。
pub fn engine_supports_hotwords(engine: &str) -> bool {
    match engine {
        "sense_voice" => false,
        _ => true,
    }
}

/// 热词 LLM 兜底纠错(`asr_common.hotword_llm_mode`)是否应该对这次识别结果
/// 生效——纯决策函数,不碰网络/配置读取,便于单测穷举四个输入维度。
///
/// - `mode` "off":永不纠错;"on":只要热词表非空且 LLM 已配置就强制纠错
///   (不看引擎是否原生支持热词,给"引擎虽支持热词但仍想再过一遍 LLM 兜底"
///   的场景用);其余取值(含默认 "auto"、未知值)按"auto"处理——只有引擎
///   原生不支持热词时才纠错。
/// - `hotwords_present` / `llm_configured` 任一为 false 时(没有热词表可纠、
///   或 LLM 服务商未配置),无论 mode 是什么都不纠错——没有可比对的热词表
///   或没有能调用的 LLM,纠错这一步做不了。
pub fn should_correct_hotwords(
    mode: &str,
    engine_supports_hotwords: bool,
    hotwords_present: bool,
    llm_configured: bool,
) -> bool {
    if !hotwords_present || !llm_configured {
        return false;
    }
    match mode {
        "off" => false,
        "on" => true,
        _ => !engine_supports_hotwords,
    }
}

/// 组装热词兜底纠错的 LLM 提示词:声明"仅修正热词同音错误"的严格指令 +
/// 热词表 + 待纠错原文,三者拼进同一条消息(经 [`crate::llm::LlmClient::chat`]
/// 的 `user` 位传入,`system` 留空——这类小任务单条消息比拆 system/user 更不
/// 容易让模型脱离指令自由发挥)。
pub fn build_hotword_correction_prompt(hotwords: &[String], raw_text: &str) -> String {
    format!(
        "你是语音识别热词纠错助手。任务:仅根据下面的「热词表」修正原文中因\
同音/近音识别错误导致的用词偏差,把错误替换成热词表里对应的正确写法。除此\
之外不要做任何修改——不要删减句子、不要改写语序、不要增删内容、不要调整\
标点。如果原文没有需要按热词表纠正的地方,原样输出原文。只输出纠正后的\
原文本身,不要输出任何解释、前后缀或引号。\n\n热词表:{}\n\n原文:{}",
        hotwords.join("、"),
        raw_text
    )
}

/// 服务端兜底:`save_hotword_groups` 落盘前
/// 调用——当前存储里任何 `readonly=true` 的组,只允许 `enabled` 变化;
/// `name`/`words`/`readonly` 本身一旦被改动就拒绝整次保存。`HotwordsTab.tsx`
/// 已经按 `readonly` 做了 UI 层防御(隐藏删除按钮/词 × 删除/输入框),但那
/// 只挡得住"正常点这个页面"的用户——任何绕过前端直接调用
/// `save_hotword_groups`(脚本/未来别的客户端/被篡改的请求)都不受 UI 约束,
/// 所以这里是唯一真正兜底的一层。今天没有任何 seed/运行时代码会产出
/// `readonly: true` 的组(见 `HotwordGroup` 顶部文档),因此这层校验目前
/// 永远走不到"发现只读组"的分支——它是为「班级名单自动组」预先铺好的
/// 防线,不是对当前功能的回归修复。
///
/// 范围严格限定为"拒绝 name/words/readonly 变化,只放行 enabled
/// 开关":不检查只读组是否被整体删除(`incoming` 里找不到该 id)——是否
/// 允许删除只读组是另一个未被本任务提出的问题,不在这里做超出范围的假设。
pub fn validate_readonly_unchanged(
    incoming: &[HotwordGroup],
    current: &[HotwordGroup],
) -> Result<(), String> {
    for cur in current.iter().filter(|g| g.readonly) {
        if let Some(new) = incoming.iter().find(|g| g.id == cur.id) {
            if new.name != cur.name || new.words != cur.words || !new.readonly {
                return Err(format!("只读词组不可修改名称/词表/只读标记: {}", cur.name));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    // ── split_words ──────────────────────────────────────────────────────

    #[test]
    fn splits_on_whitespace_and_all_delimiters() {
        assert_eq!(
            split_words("张浩 小浩,王一诺、一诺;诺诺/李明"),
            vec!["张浩", "小浩", "王一诺", "一诺", "诺诺", "李明"]
        );
    }

    #[test]
    fn splits_on_tabs_and_newlines_as_whitespace() {
        assert_eq!(
            split_words("作业\t打卡\n绘本"),
            vec!["作业", "打卡", "绘本"]
        );
    }

    #[test]
    fn collapses_runs_of_delimiters() {
        assert_eq!(split_words("作业,,  、;/打卡"), vec!["作业", "打卡"]);
    }

    #[test]
    fn trims_and_drops_empties() {
        assert_eq!(split_words("  作业  ,  ,打卡  "), vec!["作业", "打卡"]);
        assert_eq!(split_words(""), Vec::<String>::new());
        assert_eq!(split_words("   "), Vec::<String>::new());
    }

    #[test]
    fn dedups_preserving_first_occurrence_order() {
        assert_eq!(
            split_words("作业 打卡 作业 绘本 打卡"),
            vec!["作业", "打卡", "绘本"]
        );
    }

    #[test]
    fn single_word_with_no_delimiter_passes_through() {
        assert_eq!(split_words("张浩"), vec!["张浩"]);
    }

    // ── collect_enabled_words ────────────────────────────────────────────

    fn group(id: &str, enabled: bool, words: &[&str]) -> HotwordGroup {
        HotwordGroup {
            id: id.into(),
            name: id.into(),
            enabled,
            words: words.iter().map(|w| w.to_string()).collect(),
            readonly: false,
        }
    }

    #[test]
    fn collects_only_enabled_groups() {
        let groups = vec![
            group("a", true, &["张浩", "绘本"]),
            group("b", false, &["老师", "学习报告"]),
        ];
        assert_eq!(collect_enabled_words(&groups), vec!["张浩", "绘本"]);
    }

    #[test]
    fn flattens_in_group_order() {
        let groups = vec![
            group("a", true, &["老师"]),
            group("b", true, &["家长群", "学习报告"]),
        ];
        assert_eq!(
            collect_enabled_words(&groups),
            vec!["老师", "家长群", "学习报告"]
        );
    }

    #[test]
    fn dedups_across_groups_keeping_first_occurrence() {
        let groups = vec![
            group("a", true, &["作业", "打卡"]),
            group("b", true, &["打卡", "绘本"]),
        ];
        assert_eq!(collect_enabled_words(&groups), vec!["作业", "打卡", "绘本"]);
    }

    #[test]
    fn all_disabled_yields_empty() {
        let groups = vec![group("a", false, &["作业"]), group("b", false, &["打卡"])];
        assert!(collect_enabled_words(&groups).is_empty());
    }

    #[test]
    fn no_groups_yields_empty() {
        assert!(collect_enabled_words(&[]).is_empty());
    }

    #[test]
    fn skips_blank_words_within_a_group() {
        let groups = vec![group("a", true, &["作业", "  ", "打卡"])];
        assert_eq!(collect_enabled_words(&groups), vec!["作业", "打卡"]);
    }

    // ── seed_groups ──────────────────────────────────────────────────────

    #[test]
    fn seed_groups_match_design_prototype() {
        let seeds = seed_groups();
        assert_eq!(seeds.len(), 2);
        assert_eq!(seeds[0].name, "学科词汇");
        assert_eq!(seeds[0].words.len(), 6);
        assert!(seeds[0].enabled);
        assert!(!seeds[0].readonly);
        assert_eq!(seeds[1].name, "课堂用语");
        assert_eq!(seeds[1].words.len(), 3);
        assert!(seeds[1].enabled);
        assert!(!seeds[1].readonly);
        // 两组 id 不同(save_hotword_groups 的唯一性校验依赖这一点)。
        assert_ne!(seeds[0].id, seeds[1].id);
    }

    // ── validate_readonly_unchanged ──────────────────────────────────────

    fn readonly_group(id: &str, name: &str, words: &[&str]) -> HotwordGroup {
        HotwordGroup {
            id: id.into(),
            name: name.into(),
            enabled: true,
            words: words.iter().map(|w| w.to_string()).collect(),
            readonly: true,
        }
    }

    #[test]
    fn validate_readonly_unchanged_rejects_name_tamper() {
        let current = vec![readonly_group("ro-1", "三年级英语2班", &["张浩"])];
        let mut incoming = current.clone();
        incoming[0].name = "改名".into();
        let err = validate_readonly_unchanged(&incoming, &current).unwrap_err();
        assert!(err.contains("只读"), "{err}");
    }

    #[test]
    fn validate_readonly_unchanged_rejects_words_tamper() {
        let current = vec![readonly_group("ro-1", "三年级英语2班", &["张浩"])];
        let mut incoming = current.clone();
        incoming[0].words = vec!["张好".into()];
        let err = validate_readonly_unchanged(&incoming, &current).unwrap_err();
        assert!(err.contains("只读"), "{err}");
    }

    #[test]
    fn validate_readonly_unchanged_rejects_readonly_flag_tamper() {
        let current = vec![readonly_group("ro-1", "三年级英语2班", &["张浩"])];
        let mut incoming = current.clone();
        incoming[0].readonly = false;
        let err = validate_readonly_unchanged(&incoming, &current).unwrap_err();
        assert!(err.contains("只读"), "{err}");
    }

    #[test]
    fn validate_readonly_unchanged_allows_enabled_toggle() {
        let current = vec![readonly_group("ro-1", "三年级英语2班", &["张浩"])];
        let mut incoming = current.clone();
        incoming[0].enabled = false;
        assert!(validate_readonly_unchanged(&incoming, &current).is_ok());
    }

    #[test]
    fn validate_readonly_unchanged_ignores_non_readonly_groups() {
        let current = vec![group("normal", true, &["张浩"])];
        let mut incoming = current.clone();
        incoming[0].name = "随便改".into();
        incoming[0].words = vec!["随便".into()];
        assert!(validate_readonly_unchanged(&incoming, &current).is_ok());
    }

    // ── engine_supports_hotwords ─────────────────────────────────────────

    #[test]
    fn sense_voice_lacks_native_hotword_support() {
        assert!(!engine_supports_hotwords("sense_voice"));
    }

    #[test]
    fn other_known_engines_support_hotwords() {
        for engine in ["doubao", "zipformer", "zipformer_zh", "funasr_nano", "qwen3_asr"] {
            assert!(engine_supports_hotwords(engine), "{engine} 应支持热词");
        }
    }

    #[test]
    fn unknown_engine_defaults_to_supported() {
        assert!(engine_supports_hotwords("some_future_engine"));
    }

    // ── should_correct_hotwords ──────────────────────────────────────────

    #[test]
    fn auto_corrects_when_engine_lacks_hotwords_and_ready() {
        assert!(should_correct_hotwords("auto", false, true, true));
    }

    #[test]
    fn auto_skips_when_engine_supports_hotwords() {
        assert!(!should_correct_hotwords("auto", true, true, true));
    }

    #[test]
    fn auto_skips_without_hotwords() {
        assert!(!should_correct_hotwords("auto", false, false, true));
    }

    #[test]
    fn auto_skips_without_llm_configured() {
        assert!(!should_correct_hotwords("auto", false, true, false));
    }

    #[test]
    fn off_never_corrects_even_when_engine_lacks_hotwords() {
        assert!(!should_correct_hotwords("off", false, true, true));
    }

    #[test]
    fn on_forces_correction_regardless_of_engine_support() {
        assert!(should_correct_hotwords("on", true, true, true));
    }

    #[test]
    fn on_still_requires_hotwords_and_llm_configured() {
        assert!(!should_correct_hotwords("on", true, false, true));
        assert!(!should_correct_hotwords("on", true, true, false));
    }

    #[test]
    fn unknown_mode_falls_back_to_auto_behavior() {
        assert!(should_correct_hotwords("bogus", false, true, true));
        assert!(!should_correct_hotwords("bogus", true, true, true));
    }

    // ── build_hotword_correction_prompt ──────────────────────────────────

    #[test]
    fn correction_prompt_contains_hotwords_transcript_and_instruction() {
        let hotwords = vec!["张浩".to_string(), "绘本".to_string()];
        let prompt = build_hotword_correction_prompt(&hotwords, "章浩今天读了会本");
        assert!(prompt.contains("张浩、绘本"), "{prompt}");
        assert!(prompt.contains("章浩今天读了会本"), "{prompt}");
        assert!(prompt.contains("仅"), "{prompt}");
        assert!(prompt.contains("不要做任何修改") || prompt.contains("不要") , "{prompt}");
    }
}
