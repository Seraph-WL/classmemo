//! 学生匹配管线。纯代码、不依赖 LLM/DB/网络(输入是「person_ref +
//! 名单快照」,输出是「自动绑定 / 选择器 / 候选」)。**只有当前班姓名唯一精确
//! 命中(步骤1)与当前班别名/家长称呼命中(步骤2)自动绑定**,同名多命中/拼音
//! 同音/跨班/未命中一律降级为老师点选——宁多点一下,不进错数据(安全铁律,
//! 风险 #2)。

use serde::Serialize;

/// 名单快照条目(由 `store::load_roster` 提供)。`pinyin` 取自 `students.pinyin`
/// (= `store::pinyin_of(name)`),用于同音判断。
#[derive(Debug, Clone)]
pub struct RosterEntry {
    pub student_id: i64,
    pub name: String,
    pub pinyin: String,
    pub class_id: i64,
    pub class_name: String,
    pub aliases: Vec<AliasEntry>,
    /// 近期(近 7 天)事件条数,供选择器排序/提示(「最近 3 条」)。
    pub recent_record_count: i64,
}

#[derive(Debug, Clone)]
pub struct AliasEntry {
    pub alias: String,
    pub kind: String,
}

/// 需老师点选的原因(前端据此给不同文案)。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PickReason {
    /// 当前班同名多命中。
    SameName,
    /// 当前班拼音同音(如 张浩 vs 张昊)。
    Homophone,
    /// 命中在其他班级。
    OtherClass,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PickCandidate {
    pub student_id: i64,
    pub name: String,
    pub class_id: i64,
    pub class_name: String,
    /// 展示提示,如「本班 · 最近 3 条」「三 1 班」。
    pub hint: String,
}

/// 匹配结论(序列化 tag = `kind`,前端 switch 渲染)。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum MatchOutcome {
    /// 自动绑定(仅步骤1唯一精确 / 步骤2别名家长称呼)。
    AutoBind { student_id: i64 },
    /// 降级选择器(同名/同音/跨班)。
    Picker {
        reason: PickReason,
        candidates: Vec<PickCandidate>,
    },
    /// 全未命中 → 候选人物卡([关联已有][新建学生][忽略])。
    NewCandidate { name: String },
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct MatchResult {
    /// 剥离家长后缀后的基名。
    pub base_name: String,
    /// 是否为家长转述(事件应自动加「家长反馈」标签)。
    pub parent_feedback: bool,
    pub outcome: MatchOutcome,
}

/// 步骤 0:剥离家长后缀(妈妈/爸爸/家长/妈/爸),返回 (基名, 是否剥离)。
/// 长后缀优先匹配;命中的第一个后缀即为准(不会因为剥完是空又退而找更短的
/// 后缀继续剥)——剥完为空则整体不剥(如光一个「妈妈」/单字「妈」),当作
/// 普通称呼原样返回。
pub fn strip_parent_suffix(person_ref: &str) -> (String, bool) {
    let r = person_ref.trim();
    for suf in ["妈妈", "爸爸", "家长", "妈", "爸"] {
        if let Some(base) = r.strip_suffix(suf) {
            let base = base.trim();
            return if base.is_empty() {
                (r.to_string(), false)
            } else {
                (base.to_string(), true)
            };
        }
    }
    (r.to_string(), false)
}

/// 步骤 1:当前班姓名精确命中(可能多命中 = 同班同名)。
pub fn exact_matches<'a>(roster: &'a [RosterEntry], base: &str) -> Vec<&'a RosterEntry> {
    roster.iter().filter(|e| e.name == base).collect()
}

/// 步骤 2:当前班别名 / 家长称呼命中(needles 通常为 [原称呼, 基名])。
pub fn alias_matches<'a>(roster: &'a [RosterEntry], needles: &[&str]) -> Vec<&'a RosterEntry> {
    roster
        .iter()
        .filter(|e| e.aliases.iter().any(|a| needles.contains(&a.alias.as_str())))
        .collect()
}

/// 当前班名单条目 → 选择器候选(步骤1/2 的降级项都在本班,故提示「本班 …」)。
fn current_class_candidate(e: &RosterEntry) -> PickCandidate {
    let hint = if e.recent_record_count > 0 {
        format!("本班 · 最近 {} 条", e.recent_record_count)
    } else {
        "本班".to_string()
    };
    PickCandidate {
        student_id: e.student_id,
        name: e.name.clone(),
        class_id: e.class_id,
        class_name: e.class_name.clone(),
        hint,
    }
}

/// 步骤 1-2 —— **自动绑定边界**(安全铁律,风险 #2)。这是全流程中唯二会
/// 自动把事件写到某个学生名下的路径,边界必须严格如下:
/// - 步骤1 当前班姓名**唯一**精确命中 → `AutoBind`;命中多于一人(同班同名)
///   → 降级 `Picker`(`SameName`),**绝不**自动绑定歧义姓名。
/// - 步骤2(仅当步骤1无命中)当前班别名 / 家长称呼命中且指向**唯一**学生
///   → `AutoBind`;同一别名命中多个学生 → 降级 `Picker`。
///
/// 均未命中步骤1/2 → 返回 `None`(「未决,续步骤3+」信号),交由后续的
/// 步骤 3-5(拼音同音 / 跨班 / 候选人物卡)继续处理——本函数不实现步骤 3-5。
///
/// `base`:剥离家长后缀后的基名(步骤0);`alias_needles`:通常为
/// `[原 person_ref, base]`,用于比对别名 / 家长称呼。
pub fn resolve_step12(
    roster: &[RosterEntry],
    base: &str,
    alias_needles: &[&str],
) -> Option<MatchOutcome> {
    // 步骤 1:当前班姓名精确命中。
    let exact = exact_matches(roster, base);
    match exact.as_slice() {
        [] => {} // 未命中 → 落到步骤 2
        [one] => {
            return Some(MatchOutcome::AutoBind { student_id: one.student_id });
        }
        many => {
            // 同班同名:降级选择器,绝不自动绑定。
            return Some(MatchOutcome::Picker {
                reason: PickReason::SameName,
                candidates: many.iter().map(|e| current_class_candidate(e)).collect(),
            });
        }
    }

    // 步骤 2:当前班别名 / 家长称呼命中。
    let alias = alias_matches(roster, alias_needles);
    if alias.is_empty() {
        return None; // 步骤1/2 均未命中 → 交由后续步骤 3-5
    }
    // 命中的不同学生数:唯一 → 自动绑定;多于一人 → 歧义降级选择器。
    let mut ids: Vec<i64> = alias.iter().map(|e| e.student_id).collect();
    ids.sort_unstable();
    ids.dedup();
    if ids.len() == 1 {
        Some(MatchOutcome::AutoBind { student_id: ids[0] })
    } else {
        Some(MatchOutcome::Picker {
            reason: PickReason::SameName,
            candidates: alias.iter().map(|e| current_class_candidate(e)).collect(),
        })
    }
}

/// 步骤 3:当前班拼音同音(如 张浩 vs 张昊)。仅在步骤1无姓名精确命中后
/// 到达,故同音集天然不含精确名。同音口径 = [`crate::store::pinyin_of`],与
/// 建档写入 `students.pinyin` 同源;`RosterEntry.pinyin` 即该函数结果。
/// 空拼音(空 / 纯空白 / 无可转字符)不参与,避免误命中一批空拼音条目。
pub fn homophone_matches<'a>(roster: &'a [RosterEntry], base: &str) -> Vec<&'a RosterEntry> {
    let target = crate::store::pinyin_of(base);
    if target.is_empty() {
        return Vec::new();
    }
    roster.iter().filter(|e| e.pinyin == target).collect()
}

/// 步骤 4:其他班级(非当前班成员)姓名 / 别名 / 家长称呼命中。`needles`
/// 通常为 `[原 person_ref, 基名]`,与步骤2同口径比对别名。
pub fn other_class_matches<'a>(
    roster: &'a [RosterEntry],
    base: &str,
    needles: &[&str],
) -> Vec<&'a RosterEntry> {
    roster
        .iter()
        .filter(|e| e.name == base || e.aliases.iter().any(|a| needles.contains(&a.alias.as_str())))
        .collect()
}

/// 其他班名单条目 → 选择器候选(跨班,提示直接给班名,便于老师判断)。
fn other_class_candidate(e: &RosterEntry) -> PickCandidate {
    PickCandidate {
        student_id: e.student_id,
        name: e.name.clone(),
        class_id: e.class_id,
        class_name: e.class_name.clone(),
        hint: e.class_name.clone(),
    }
}

/// 顶层派发。`current` = 当前班成员名单快照,`others` = 非当前班成员名单
/// 快照(均由 `store::load_roster` 提供)。按以下顺序:
/// 步骤0 剥离家长后缀 → 步骤1 当前班姓名精确 → 步骤2 当前班别名/家长称呼 →
/// 步骤3 当前班拼音同音 → 步骤4 跨班姓名/别名 → 步骤5 候选人物卡,**首个决定
/// 项即返回**。
///
/// ★安全铁律(风险 #2):**只有步骤1唯一精确、步骤2唯一别名/家长称呼会自动
/// 绑定**(集中在 [`resolve_step12`],全流程唯二 AutoBind 路径)。步骤 3-5——
/// 同音 / 跨班 / 未命中——**一律**降级选择器或候选,绝不静默写库。`parent_feedback`
/// (家长转述,事件应自动加「家长反馈」标签)贯穿到最终 `MatchResult`。
pub fn match_person(person_ref: &str, current: &[RosterEntry], others: &[RosterEntry]) -> MatchResult {
    let (base, parent_feedback) = strip_parent_suffix(person_ref);
    let original = person_ref.trim();
    let needles = [original, base.as_str()];

    // 步骤 1-2(唯二自动绑定边界):复用 resolve_step12,None = 未决。
    let outcome = resolve_step12(current, &base, &needles).unwrap_or_else(|| {
        // 步骤 3:当前班拼音同音 → 选择器(同音绝不自动绑定)。
        let homo = homophone_matches(current, &base);
        if !homo.is_empty() {
            return MatchOutcome::Picker {
                reason: PickReason::Homophone,
                candidates: homo.iter().map(|e| current_class_candidate(e)).collect(),
            };
        }
        // 步骤 4:其他班 姓名/别名 → 选择器(可能是老师其他班的学生,不自动绑定)。
        let other = other_class_matches(others, &base, &needles);
        if !other.is_empty() {
            return MatchOutcome::Picker {
                reason: PickReason::OtherClass,
                candidates: other.iter().map(|e| other_class_candidate(e)).collect(),
            };
        }
        // 步骤 5:全未命中 → 候选人物卡([关联已有][新建学生][忽略])。
        MatchOutcome::NewCandidate { name: base.clone() }
    });

    MatchResult {
        base_name: base,
        parent_feedback,
        outcome,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // 名单构造 helper。aliases: (别名, kind)。
    fn entry(id: i64, name: &str, class_id: i64, class_name: &str, aliases: &[(&str, &str)]) -> RosterEntry {
        RosterEntry {
            student_id: id,
            name: name.to_string(),
            pinyin: crate::store::pinyin_of(name),
            class_id,
            class_name: class_name.to_string(),
            aliases: aliases
                .iter()
                .map(|(a, k)| AliasEntry { alias: a.to_string(), kind: k.to_string() })
                .collect(),
            recent_record_count: 0,
        }
    }

    #[test]
    fn exact_matches_unique_and_multi() {
        let roster = vec![
            entry(1, "张浩", 10, "三2班", &[]),
            entry(2, "张浩", 10, "三2班", &[]), // 同班同名
            entry(3, "李明", 10, "三2班", &[]),
        ];
        assert_eq!(exact_matches(&roster, "张浩").len(), 2);
        assert_eq!(exact_matches(&roster, "李明").len(), 1);
        assert!(exact_matches(&roster, "赵六").is_empty());
    }

    #[test]
    fn alias_matches_nickname_and_parent_title() {
        let roster = vec![entry(
            1,
            "王一诺",
            10,
            "三2班",
            &[("诺诺", "nickname"), ("一诺妈妈", "parent_title")],
        )];
        assert_eq!(alias_matches(&roster, &["诺诺"]).len(), 1);
        assert_eq!(alias_matches(&roster, &["一诺妈妈"]).len(), 1);
        assert!(alias_matches(&roster, &["不存在"]).is_empty());
    }

    // ── 步骤 1-2 自动绑定边界(resolve_step12)────────────────────────

    #[test]
    fn step1_unique_exact_auto_binds() {
        let roster = vec![entry(1, "张浩", 10, "三2班", &[]), entry(2, "李明", 10, "三2班", &[])];
        assert_eq!(
            resolve_step12(&roster, "张浩", &["张浩"]),
            Some(MatchOutcome::AutoBind { student_id: 1 })
        );
    }

    #[test]
    fn step1_same_name_downgrades_to_picker() {
        // ★安全铁律核心用例:同班同名绝不自动绑定,一律降级选择器。
        let roster = vec![
            entry(1, "张浩", 10, "三2班", &[]),
            entry(2, "张浩", 10, "三2班", &[]),
            entry(3, "李明", 10, "三2班", &[]),
        ];
        let out = resolve_step12(&roster, "张浩", &["张浩"]);
        match out {
            Some(MatchOutcome::Picker { reason, candidates }) => {
                assert_eq!(reason, PickReason::SameName);
                assert_eq!(candidates.len(), 2);
                let ids: Vec<i64> = candidates.iter().map(|c| c.student_id).collect();
                assert_eq!(ids, vec![1, 2]);
            }
            other => panic!("同名多命中必须降级 Picker,绝不 AutoBind,实际: {other:?}"),
        }
        // 显式断言:一定不是 AutoBind。
        assert!(!matches!(
            resolve_step12(&roster, "张浩", &["张浩"]),
            Some(MatchOutcome::AutoBind { .. })
        ));
    }

    #[test]
    fn step2_alias_nickname_auto_binds() {
        // person_ref="诺诺" → 基名"诺诺"(无家长后缀),步骤1无姓名命中,
        // 步骤2 别名命中 → 自动绑定。
        let roster = vec![entry(1, "王一诺", 10, "三2班", &[("诺诺", "nickname")])];
        assert_eq!(
            resolve_step12(&roster, "诺诺", &["诺诺"]),
            Some(MatchOutcome::AutoBind { student_id: 1 })
        );
    }

    #[test]
    fn step2_parent_title_alias_auto_binds() {
        // person_ref="一诺妈妈" → 剥离得基名"一诺"(is_parent),
        // needles=[原称呼, 基名]。步骤1"一诺"无姓名命中(学生叫"王一诺"),
        // 步骤2 家长称呼别名命中 → 自动绑定。
        let roster = vec![entry(1, "王一诺", 10, "三2班", &[("一诺妈妈", "parent_title")])];
        assert_eq!(
            resolve_step12(&roster, "一诺", &["一诺妈妈", "一诺"]),
            Some(MatchOutcome::AutoBind { student_id: 1 })
        );
    }

    #[test]
    fn step1_precedes_step2() {
        // 姓名精确命中优先于别名(步骤顺序)。
        let roster = vec![
            entry(1, "张浩", 10, "三2班", &[]),
            entry(2, "李明", 10, "三2班", &[("张浩", "nickname")]),
        ];
        assert_eq!(
            resolve_step12(&roster, "张浩", &["张浩"]),
            Some(MatchOutcome::AutoBind { student_id: 1 })
        );
    }

    #[test]
    fn step2_ambiguous_alias_downgrades_to_picker() {
        // 同一别名命中当前班不同学生 → 歧义,绝不自动绑定,降级选择器。
        let roster = vec![
            entry(1, "王一诺", 10, "三2班", &[("诺诺", "nickname")]),
            entry(2, "赵一诺", 10, "三2班", &[("诺诺", "nickname")]),
        ];
        match resolve_step12(&roster, "诺诺", &["诺诺"]) {
            Some(MatchOutcome::Picker { reason, candidates }) => {
                assert_eq!(reason, PickReason::SameName);
                assert_eq!(candidates.len(), 2);
            }
            other => panic!("别名歧义必须降级 Picker,实际: {other:?}"),
        }
    }

    #[test]
    fn no_step1_or_step2_match_falls_through_to_later_steps() {
        // 步骤1/2 均未命中 → 返回 None(未决信号),交由后续步骤 3-5。
        let roster = vec![entry(1, "张浩", 10, "三2班", &[("诺诺", "nickname")])];
        assert_eq!(resolve_step12(&roster, "赵六", &["赵六"]), None);
    }

    #[test]
    fn strips_parent_suffixes() {
        assert_eq!(strip_parent_suffix("一诺妈妈"), ("一诺".to_string(), true));
        assert_eq!(strip_parent_suffix("张浩爸爸"), ("张浩".to_string(), true));
        assert_eq!(strip_parent_suffix("李明家长"), ("李明".to_string(), true));
    }

    #[test]
    fn no_suffix_passthrough() {
        assert_eq!(strip_parent_suffix("张浩"), ("张浩".to_string(), false));
    }

    #[test]
    fn bare_suffix_is_not_stripped() {
        // 光一个「妈妈」剥完就空了,不剥,当作普通称呼。
        assert_eq!(strip_parent_suffix("妈妈"), ("妈妈".to_string(), false));
    }

    #[test]
    fn wang_jiazhang_strips_to_wang() {
        // 边界用例:王家长 → 王 + is_parent_ref(单字基名一样要剥)。
        assert_eq!(strip_parent_suffix("王家长"), ("王".to_string(), true));
    }

    #[test]
    fn bare_short_suffix_is_not_stripped() {
        // 与「妈妈」同理:单字后缀「妈」独占整个 person_ref 时剥完也是空,
        // 不剥,当作普通称呼(而非误判为「以妈结尾但不是家长后缀」的名字)。
        assert_eq!(strip_parent_suffix("妈"), ("妈".to_string(), false));
    }

    #[test]
    fn name_literally_ending_in_ma_is_still_treated_as_parent_ref() {
        // strip_parent_suffix 是纯字符串操作,不比对花名册:任何以
        // 「妈/爸/家长」结尾且剥完非空的 person_ref 都按家长后缀处理——
        // 即便剩余部分恰好是别的完整人名而非「张三」+「妈」的组合。
        // 判断是否采信/是否要降级选择器是后续 matcher 步骤(1/2)的事,
        // 不在本函数职责内。
        assert_eq!(strip_parent_suffix("秀妈"), ("秀".to_string(), true));
    }

    // ── 步骤 3-4 命中函数(纯过滤)─────────────────────────────────

    #[test]
    fn homophone_matches_pinyin_equality() {
        // 同音 = 拼音相等(张浩/张昊 → zhanghao),非同音不命中。
        let roster = vec![
            entry(1, "张浩", 10, "三2班", &[]),
            entry(2, "李明", 10, "三2班", &[]),
        ];
        let hits = homophone_matches(&roster, "张昊");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].student_id, 1);
        assert!(homophone_matches(&roster, "赵六").is_empty());
    }

    #[test]
    fn homophone_matches_empty_pinyin_guard() {
        // 空 / 纯空白基名拼音为空,guard 直接返回空,不误命中。
        let roster = vec![entry(1, "张浩", 10, "三2班", &[])];
        assert!(homophone_matches(&roster, "   ").is_empty());
        assert!(homophone_matches(&roster, "").is_empty());
    }

    #[test]
    fn other_class_matches_name_and_alias() {
        let roster = vec![
            entry(9, "李鸣", 11, "三1班", &[("小鸣", "nickname")]),
            entry(10, "王五", 11, "三1班", &[]),
        ];
        assert_eq!(other_class_matches(&roster, "李鸣", &["李鸣"]).len(), 1);
        assert_eq!(other_class_matches(&roster, "小鸣", &["小鸣"]).len(), 1);
        assert!(other_class_matches(&roster, "赵六", &["赵六"]).is_empty());
    }

    // ── 顶层派发 match_person(strip → 步骤 1→2→3→4→5,首个决定项)──────

    // 断言便捷函数:仅当结果为 AutoBind 时返回其 student_id。
    fn autobind_id(r: &MatchResult) -> Option<i64> {
        match r.outcome {
            MatchOutcome::AutoBind { student_id } => Some(student_id),
            _ => None,
        }
    }

    #[test]
    fn dispatch_step1_unique_exact_auto_binds() {
        let cur = vec![entry(1, "张浩", 10, "三2班", &[]), entry(2, "李明", 10, "三2班", &[])];
        let r = match_person("张浩", &cur, &[]);
        assert_eq!(autobind_id(&r), Some(1));
        assert!(!r.parent_feedback);
        assert_eq!(r.base_name, "张浩");
    }

    #[test]
    fn dispatch_step1_same_name_multi_degrades_to_picker() {
        // 安全铁律:同班同名不得自动绑定,降级选择器。
        let cur = vec![entry(1, "张浩", 10, "三2班", &[]), entry(2, "张浩", 10, "三2班", &[])];
        let r = match_person("张浩", &cur, &[]);
        assert!(autobind_id(&r).is_none());
        match r.outcome {
            MatchOutcome::Picker { reason, candidates } => {
                assert_eq!(reason, PickReason::SameName);
                assert_eq!(candidates.len(), 2);
            }
            other => panic!("应降级选择器,实际 {other:?}"),
        }
    }

    #[test]
    fn dispatch_step2_nickname_and_parent_title_auto_bind() {
        let cur = vec![entry(1, "王一诺", 10, "三2班", &[("诺诺", "nickname"), ("一诺妈妈", "parent_title")])];
        // 昵称自动绑定(非家长转述)。
        let r1 = match_person("诺诺", &cur, &[]);
        assert_eq!(autobind_id(&r1), Some(1));
        assert!(!r1.parent_feedback);
        // 家长称呼(原称呼命中 parent_title)自动绑定,且标记家长反馈。
        let r2 = match_person("一诺妈妈", &cur, &[]);
        assert_eq!(autobind_id(&r2), Some(1));
        assert!(r2.parent_feedback);
        assert_eq!(r2.base_name, "一诺"); // 剥离后基名
    }

    #[test]
    fn dispatch_step0_strip_then_step1_exact_auto_binds_with_parent_flag() {
        // 「张浩妈妈」剥出「张浩」,当前班精确命中 → 自动绑定 + 家长反馈。
        let cur = vec![entry(1, "张浩", 10, "三2班", &[])];
        let r = match_person("张浩妈妈", &cur, &[]);
        assert_eq!(autobind_id(&r), Some(1));
        assert!(r.parent_feedback);
        assert_eq!(r.base_name, "张浩");
    }

    #[test]
    fn step3_homophone_never_auto_binds() {
        // 当前班有「张浩」,原话「张昊」(同音、无精确)→ 选择器,绝不自动绑定。
        let cur = vec![entry(1, "张浩", 10, "三2班", &[])];
        let r = match_person("张昊", &cur, &[]);
        assert!(autobind_id(&r).is_none());
        match r.outcome {
            MatchOutcome::Picker { reason, candidates } => {
                assert_eq!(reason, PickReason::Homophone);
                assert_eq!(candidates.len(), 1);
                assert_eq!(candidates[0].student_id, 1);
            }
            other => panic!("应同音选择器,实际 {other:?}"),
        }
    }

    #[test]
    fn step3_homophone_multi_all_in_picker() {
        // 多个同音学生全部进选择器,绝不自动绑定(章浩 ≟ 张浩/张昊 → zhanghao)。
        let cur = vec![
            entry(1, "张浩", 10, "三2班", &[]),
            entry(2, "张昊", 10, "三2班", &[]),
        ];
        let r = match_person("章浩", &cur, &[]);
        assert!(autobind_id(&r).is_none());
        match r.outcome {
            MatchOutcome::Picker { reason, candidates } => {
                assert_eq!(reason, PickReason::Homophone);
                assert_eq!(candidates.len(), 2);
            }
            other => panic!("应同音选择器,实际 {other:?}"),
        }
    }

    #[test]
    fn step4_other_class_match_is_picker() {
        let cur = vec![entry(1, "张浩", 10, "三2班", &[])];
        let others = vec![entry(9, "李鸣", 11, "三1班", &[])];
        let r = match_person("李鸣", &cur, &others);
        assert!(autobind_id(&r).is_none());
        match r.outcome {
            MatchOutcome::Picker { reason, candidates } => {
                assert_eq!(reason, PickReason::OtherClass);
                assert_eq!(candidates.len(), 1);
                assert_eq!(candidates[0].class_name, "三1班");
                assert_eq!(candidates[0].student_id, 9);
            }
            other => panic!("应跨班选择器,实际 {other:?}"),
        }
    }

    #[test]
    fn step4_other_class_alias_match_is_picker() {
        // 跨班也走 姓名 / 别名 / 家长称呼命中。
        let cur = vec![entry(1, "张浩", 10, "三2班", &[])];
        let others = vec![entry(9, "李鸣", 11, "三1班", &[("小鸣", "nickname")])];
        let r = match_person("小鸣", &cur, &others);
        assert!(autobind_id(&r).is_none());
        match r.outcome {
            MatchOutcome::Picker { reason, candidates } => {
                assert_eq!(reason, PickReason::OtherClass);
                assert_eq!(candidates[0].student_id, 9);
            }
            other => panic!("应跨班选择器,实际 {other:?}"),
        }
    }

    #[test]
    fn step5_no_match_yields_new_candidate() {
        let cur = vec![entry(1, "张浩", 10, "三2班", &[])];
        let r = match_person("赵六", &cur, &[]);
        assert_eq!(r.outcome, MatchOutcome::NewCandidate { name: "赵六".to_string() });
        assert!(!r.parent_feedback);
        assert_eq!(r.base_name, "赵六");
    }

    #[test]
    fn dispatch_parent_ref_to_candidate_carries_parent_feedback() {
        // 全流程集成:家长转述且步骤 1-4 全未命中 → 候选卡,仍标记家长反馈,基名已剥离。
        let cur = vec![entry(1, "张浩", 10, "三2班", &[])];
        let r = match_person("赵六妈妈", &cur, &[]);
        assert_eq!(r.outcome, MatchOutcome::NewCandidate { name: "赵六".to_string() });
        assert!(r.parent_feedback);
        assert_eq!(r.base_name, "赵六");
    }

    #[test]
    fn dispatch_step_precedence_exact_beats_homophone() {
        // 步骤优先级:既精确命中当前班、又存在同音学生 → 步骤1 先决(自动绑定精确名),
        // 不落到步骤3 同音选择器。
        let cur = vec![
            entry(1, "张浩", 10, "三2班", &[]), // 精确
            entry(2, "张昊", 10, "三2班", &[]), // 同音
        ];
        let r = match_person("张浩", &cur, &[]);
        assert_eq!(autobind_id(&r), Some(1));
    }

    #[test]
    fn dispatch_current_homophone_precedes_other_class() {
        // 步骤3(当前班同音)先于步骤4(跨班):同音在本班即出本班选择器,不再看其他班。
        let cur = vec![entry(1, "张浩", 10, "三2班", &[])];
        let others = vec![entry(9, "张昊", 11, "三1班", &[])];
        let r = match_person("章浩", &cur, &others);
        match r.outcome {
            MatchOutcome::Picker { reason, candidates } => {
                assert_eq!(reason, PickReason::Homophone);
                assert_eq!(candidates.len(), 1);
                assert_eq!(candidates[0].student_id, 1);
            }
            other => panic!("同音应先于跨班,实际 {other:?}"),
        }
    }
}
