//! Hotkey 匹配状态机。
//! 支持录音键(toggle/hold)与 one-shot 键(面板键、今日待办键)两种绑定,用
//! BindingAction 区分动作(StartRecording/StopRecording/OpenPanel/OpenToday),
//! 用 longest_match 在前缀冲突时选出最长满足的绑定再按 action 分派。

use keytap::{EventKind, Key};
use std::collections::HashSet;

use super::{BindingAction, HotkeyBinding, HotkeyMode};

/// listener 派发的动作。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HotkeyAction {
    StartRecording,
    StopRecording,
    OpenPanel,
    OpenToday,
}

/// 绑定动作是否为 one-shot(和弦按满触发一次,松开后重新武装),对应的话把
/// action 映射成要派发的 HotkeyAction;录音键(Record)不是 one-shot,返回 None。
fn oneshot_action(action: BindingAction) -> Option<HotkeyAction> {
    match action {
        BindingAction::Panel => Some(HotkeyAction::OpenPanel),
        BindingAction::Today => Some(HotkeyAction::OpenToday),
        BindingAction::Record => None,
    }
}

/// 纯状态机:在 keytap 原始事件流上匹配和弦。
/// - 录音键 hold:和弦按满(keydown)即刻开始,松开任一键即停(零延迟)。
/// - 录音键 toggle:一次"按下-松开"完整周期(held 清空)时切换开始/停止。
/// - one-shot 键(面板键/今日待办键):和弦按满(keydown)触发一次对应动作,
///   松开后重新武装,避免长按连发。
#[derive(Debug, Default)]
pub struct MatcherState {
    held: HashSet<Key>,
    /// 录音键当前是否在录音;`Some(mode)` 记录是哪种模式启动的。
    recording: Option<HotkeyMode>,
    /// hold 模式下启动录音的那个绑定的索引;其和弦不再全满即停止。
    active_hold: Option<usize>,
    /// 本次按下周期内 longest_match 选出的、键数最多的赢家绑定索引;held 清空时
    /// 据此收敛 toggle 切换 / 被更长超集遮蔽而推迟触发的 one-shot 动作。录音路径
    /// 不再用裸和弦子集满足度旁路 longest_match。
    cycle_best: Option<usize>,
    /// 当前处于"已触发未松开"状态的 one-shot 绑定索引,用于防长按/keyrepeat
    /// 连发。同一时刻至多一个 one-shot 绑定能是 longest_match 的赢家,故单个
    /// `Option<usize>` 足够(不需要按绑定各留一个标志位)。
    armed_oneshot: Option<usize>,
}

impl MatcherState {
    pub fn new() -> Self {
        Self::default()
    }

    /// app 在带外结束录音/取消录制后,清空所有 matcher 侧状态。
    pub fn reset_recording(&mut self) {
        self.held.clear();
        self.recording = None;
        self.active_hold = None;
        self.cycle_best = None;
        self.armed_oneshot = None;
    }

    /// 录音因**非快捷键**原因结束(说完自动停 / ASR 收尾,session 广播
    /// `recorder:state=idle`)时调用:只把 toggle 的内部录音态复位。否则 toggle
    /// 会与实际录音态错位——自动停后下一次按快捷键空转成 stop(此时并未在录),
    /// 再下一次才 start。不动 `held`/`armed_oneshot`,避免影响正在进行的按键周期。
    pub fn clear_recording(&mut self) {
        self.recording = None;
    }

    pub fn process(&mut self, kind: EventKind, bindings: &[HotkeyBinding]) -> Vec<HotkeyAction> {
        let mut actions = Vec::new();
        match kind {
            EventKind::KeyDown(k) => {
                self.held.insert(k);
                // 当前"最长满足"的绑定是本次事件唯一的赢家:所有分派(含录音)都以它
                // 为准,不再用裸录音和弦的子集满足度旁路 longest_match。
                if let Some(idx) = longest_match(&self.held, bindings) {
                    // 记录本周期迄今键数最多的赢家;held 清空时据此收敛 toggle / 延迟 panel。
                    let better = match self.cycle_best {
                        None => true,
                        Some(prev) => bindings[idx].keys.len() > bindings[prev].keys.len(),
                    };
                    if better {
                        self.cycle_best = Some(idx);
                    }
                    // 仅当赢家"极大"(没有更长超集绑定可能再抢走它)时才在 keydown 即时
                    // 触发;非极大者(是某更长绑定的严格子集)推迟到 held 清空收敛,
                    // 杜绝子集绑定抢跑造成的 double-fire。
                    if is_maximal(idx, bindings) {
                        match bindings[idx].action {
                            BindingAction::Panel | BindingAction::Today => {
                                if self.armed_oneshot != Some(idx) {
                                    self.armed_oneshot = Some(idx);
                                    actions.push(oneshot_action(bindings[idx].action).unwrap());
                                }
                            }
                            BindingAction::Record => {
                                if bindings[idx].mode == HotkeyMode::Hold
                                    && self.recording.is_none()
                                {
                                    self.recording = Some(HotkeyMode::Hold);
                                    self.active_hold = Some(idx);
                                    actions.push(HotkeyAction::StartRecording);
                                }
                            }
                        }
                    }
                }
            }
            EventKind::KeyUp(k) => {
                self.held.remove(&k);
                // hold 录音:其和弦不再全满即刻停止(零延迟)。
                if let Some(HotkeyMode::Hold) = self.recording {
                    let still = self
                        .active_hold
                        .map(|i| chord_held(&bindings[i], &self.held))
                        .unwrap_or(false);
                    if !still {
                        self.recording = None;
                        self.active_hold = None;
                        actions.push(HotkeyAction::StopRecording);
                    }
                }
                // one-shot 键松开(和弦不再全满)后重新武装,防长按/keyrepeat 连发。
                if let Some(idx) = self.armed_oneshot {
                    if !chord_held(&bindings[idx], &self.held) {
                        self.armed_oneshot = None;
                    }
                }
                // held 清空 = 一个完整按下周期结束:按 longest_match 选出的本周期唯一
                // 赢家收敛 toggle 切换 / 被遮蔽推迟的 panel one-shot,恰好一个动作。
                if self.held.is_empty() {
                    self.resolve_cycle_end(bindings, &mut actions);
                    self.cycle_best = None;
                }
            }
            EventKind::KeyRepeat(_) => {}
        }
        actions
    }

    /// held 清空时收敛本周期唯一赢家(cycle_best):toggle 录音在此切换开/停;非极大
    /// (被更长超集遮蔽)的 one-shot 动作在此补触发——极大的 one-shot 已在 keydown
    /// 即时触发过,不再重复。hold 已在 keydown/keyup 处理完毕,此处不动。
    fn resolve_cycle_end(&mut self, bindings: &[HotkeyBinding], actions: &mut Vec<HotkeyAction>) {
        if let Some(idx) = self.cycle_best {
            match bindings[idx].action {
                BindingAction::Panel | BindingAction::Today => {
                    if !is_maximal(idx, bindings) {
                        // 延迟到收敛才触发;held 已空,无需 arm。
                        actions.push(oneshot_action(bindings[idx].action).unwrap());
                    }
                }
                BindingAction::Record => {
                    if bindings[idx].mode == HotkeyMode::Toggle {
                        match self.recording {
                            None => {
                                self.recording = Some(HotkeyMode::Toggle);
                                actions.push(HotkeyAction::StartRecording);
                            }
                            Some(HotkeyMode::Toggle) => {
                                self.recording = None;
                                actions.push(HotkeyAction::StopRecording);
                            }
                            Some(HotkeyMode::Hold) => {}
                        }
                    }
                }
            }
        }
    }

    /// listener 空闲 tick 调用:回收因丢失 keyup 卡住的 held 键,只在非录音时。
    pub fn clear_stale_held(&mut self) {
        if self.recording.is_none() && !self.held.is_empty() {
            self.held.clear();
            self.cycle_best = None;
            self.armed_oneshot = None;
        }
    }
}

fn chord_held(b: &HotkeyBinding, held: &HashSet<Key>) -> bool {
    !b.keys.is_empty() && b.keys.iter().all(|k| held.contains(k))
}

/// 绑定 idx 是否"极大":没有别的绑定的键集是它的严格超集。极大绑定不可能被更长
/// 组合抢走,故其动作可在 keydown 即时触发;非极大者(某更长绑定的严格子集)须
/// 推迟到 held 清空经 cycle_best 收敛,避免子集绑定抢跑与 double-fire。
fn is_maximal(idx: usize, bindings: &[HotkeyBinding]) -> bool {
    let me = &bindings[idx];
    !bindings.iter().enumerate().any(|(j, b)| {
        j != idx && b.keys.len() > me.keys.len() && me.keys.iter().all(|k| b.keys.contains(k))
    })
}

/// 最长匹配:所有 keys ⊆ held 的绑定里键数最多者胜,
/// 平局按注册顺序(靠前者胜)。
pub fn longest_match(held: &HashSet<Key>, bindings: &[HotkeyBinding]) -> Option<usize> {
    let mut best: Option<(usize, usize)> = None;
    for (i, b) in bindings.iter().enumerate() {
        if chord_held(b, held) {
            let len = b.keys.len();
            let take = match best {
                None => true,
                Some((_, best_len)) => len > best_len,
            };
            if take {
                best = Some((i, len));
            }
        }
    }
    best.map(|(i, _)| i)
}

fn hotkey_event_key(kind: EventKind) -> Option<Key> {
    match kind {
        EventKind::KeyDown(key) | EventKind::KeyUp(key) | EventKind::KeyRepeat(key) => Some(key),
    }
}

/// 事件是否涉及某个注册绑定的键;listener 在边界丢弃其它一切,防止 CapsLock/
/// NumLock 等丢失 keyup 的键卡住 held。
pub(super) fn is_relevant_hotkey_event(kind: EventKind, bindings: &[HotkeyBinding]) -> bool {
    hotkey_event_key(kind)
        .map(|k| bindings.iter().any(|b| b.keys.contains(&k)))
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use keytap::{EventKind, Key};

    fn down(k: Key) -> EventKind {
        EventKind::KeyDown(k)
    }
    fn up(k: Key) -> EventKind {
        EventKind::KeyUp(k)
    }

    fn rec(keys: &[Key], mode: HotkeyMode) -> HotkeyBinding {
        HotkeyBinding {
            keys: keys.iter().copied().collect(),
            mode,
            action: BindingAction::Record,
        }
    }
    fn panel(keys: &[Key]) -> HotkeyBinding {
        HotkeyBinding {
            keys: keys.iter().copied().collect(),
            mode: HotkeyMode::Toggle,
            action: BindingAction::Panel,
        }
    }
    fn today(keys: &[Key]) -> HotkeyBinding {
        HotkeyBinding {
            keys: keys.iter().copied().collect(),
            mode: HotkeyMode::Toggle,
            action: BindingAction::Today,
        }
    }
    fn run(bindings: &[HotkeyBinding], events: &[EventKind]) -> Vec<HotkeyAction> {
        let mut m = MatcherState::new();
        let mut out = Vec::new();
        for e in events {
            out.extend(m.process(*e, bindings));
        }
        out
    }

    #[test]
    fn toggle_pure_modifier_combo_starts_then_stops() {
        // 核心场景:右⌘+右⌥ 纯修饰键 toggle。
        let b = [rec(&[Key::MetaRight, Key::AltRight], HotkeyMode::Toggle)];
        let a = run(
            &b,
            &[
                down(Key::MetaRight),
                down(Key::AltRight),
                up(Key::AltRight),
                up(Key::MetaRight),
                down(Key::MetaRight),
                down(Key::AltRight),
                up(Key::AltRight),
                up(Key::MetaRight),
            ],
        );
        assert_eq!(
            a,
            vec![HotkeyAction::StartRecording, HotkeyAction::StopRecording]
        );
    }

    #[test]
    fn hold_starts_on_keydown_stops_on_release() {
        let b = [rec(&[Key::ControlLeft], HotkeyMode::Hold)];
        let a = run(&b, &[down(Key::ControlLeft), up(Key::ControlLeft)]);
        assert_eq!(
            a,
            vec![HotkeyAction::StartRecording, HotkeyAction::StopRecording]
        );
    }

    #[test]
    fn panel_fires_once_per_press_and_rearms() {
        let b = [panel(&[Key::MetaLeft, Key::ShiftLeft, Key::M])];
        let a = run(
            &b,
            &[
                down(Key::MetaLeft),
                down(Key::ShiftLeft),
                down(Key::M), // 触发一次
                down(Key::M), // keyrepeat/重复 down 不再触发
                up(Key::M),
                up(Key::ShiftLeft),
                up(Key::MetaLeft), // 松开→重新武装
                down(Key::MetaLeft),
                down(Key::ShiftLeft),
                down(Key::M), // 再触发一次
            ],
        );
        assert_eq!(a, vec![HotkeyAction::OpenPanel, HotkeyAction::OpenPanel]);
    }

    #[test]
    fn today_fires_once_per_press_and_rearms() {
        // 今日待办键与面板键共用同一套 one-shot 语义:按满触发一次,长按/
        // keyrepeat 不连发,松开后重新武装。
        let b = [today(&[Key::MetaLeft, Key::ShiftLeft, Key::T])];
        let a = run(
            &b,
            &[
                down(Key::MetaLeft),
                down(Key::ShiftLeft),
                down(Key::T), // 触发一次
                down(Key::T), // keyrepeat/重复 down 不再触发
                up(Key::T),
                up(Key::ShiftLeft),
                up(Key::MetaLeft), // 松开→重新武装
                down(Key::MetaLeft),
                down(Key::ShiftLeft),
                down(Key::T), // 再触发一次
            ],
        );
        assert_eq!(a, vec![HotkeyAction::OpenToday, HotkeyAction::OpenToday]);
    }

    #[test]
    fn panel_and_today_are_independent_oneshots() {
        // 两个 one-shot 绑定各自独立武装/触发,互不干扰(先后按,不同时按)。
        let b = [
            panel(&[Key::MetaLeft, Key::ShiftLeft, Key::M]),
            today(&[Key::MetaLeft, Key::ShiftLeft, Key::T]),
        ];
        let a = run(
            &b,
            &[
                down(Key::MetaLeft),
                down(Key::ShiftLeft),
                down(Key::M),
                up(Key::M),
                up(Key::ShiftLeft),
                up(Key::MetaLeft),
                down(Key::MetaLeft),
                down(Key::ShiftLeft),
                down(Key::T),
                up(Key::T),
                up(Key::ShiftLeft),
                up(Key::MetaLeft),
            ],
        );
        assert_eq!(a, vec![HotkeyAction::OpenPanel, HotkeyAction::OpenToday]);
    }

    #[test]
    fn panel_press_does_not_stop_active_toggle_recording() {
        // 录音 toggle 进行中,按面板组合:触发 OpenPanel,但不停止录音。
        let b = [
            rec(
                &[Key::MetaLeft, Key::ShiftLeft, Key::Space],
                HotkeyMode::Toggle,
            ),
            panel(&[Key::MetaLeft, Key::ShiftLeft, Key::M]),
        ];
        let a = run(
            &b,
            &[
                down(Key::MetaLeft),
                down(Key::ShiftLeft),
                down(Key::Space),
                up(Key::Space),
                up(Key::ShiftLeft),
                up(Key::MetaLeft), // 录音开始
                down(Key::MetaLeft),
                down(Key::ShiftLeft),
                down(Key::M),
                up(Key::M),
                up(Key::ShiftLeft),
                up(Key::MetaLeft), // 面板触发,录音继续
            ],
        );
        assert_eq!(
            a,
            vec![HotkeyAction::StartRecording, HotkeyAction::OpenPanel]
        );
    }

    #[test]
    fn longest_match_prefers_more_keys_then_registration_order() {
        let b = [rec(&[Key::A], HotkeyMode::Toggle), panel(&[Key::A, Key::B])];
        let held: HashSet<Key> = [Key::A, Key::B].into_iter().collect();
        assert_eq!(longest_match(&held, &b), Some(1)); // 更长的面板胜
        let held: HashSet<Key> = [Key::A].into_iter().collect();
        assert_eq!(longest_match(&held, &b), Some(0));
    }

    #[test]
    fn relevant_event_allowlist_drops_unregistered_keys() {
        let b = [rec(&[Key::Function], HotkeyMode::Toggle)];
        assert!(!is_relevant_hotkey_event(down(Key::CapsLock), &b));
        assert!(!is_relevant_hotkey_event(down(Key::Space), &b));
        assert!(is_relevant_hotkey_event(down(Key::Function), &b));
    }

    #[test]
    fn clear_stale_held_only_while_idle() {
        let b = [rec(&[Key::Function], HotkeyMode::Hold)];
        let mut m = MatcherState::new();
        assert_eq!(
            m.process(down(Key::Function), &b),
            vec![HotkeyAction::StartRecording]
        );
        m.clear_stale_held(); // 录音中不清
        assert_eq!(
            m.process(up(Key::Function), &b),
            vec![HotkeyAction::StopRecording]
        );
        m.process(down(Key::Function), &b); // 卡一个键
        m.process(up(Key::Function), &b);
        // 用带外 held 泄漏模拟:直接 reset 后再验证 idle 清理不 panic。
        m.reset_recording();
        m.clear_stale_held();
    }

    #[test]
    fn reset_recording_prevents_stray_stop() {
        let b = [rec(&[Key::F13], HotkeyMode::Hold)];
        let mut m = MatcherState::new();
        assert_eq!(m.process(down(Key::F13), &b).len(), 1);
        m.reset_recording();
        assert!(m.process(up(Key::F13), &b).is_empty());
    }

    #[test]
    fn clear_recording_prevents_stray_stop_after_out_of_band_stop() {
        // toggle 模式下录音"自己结束"(说完自动停 / ASR 收尾,session 广播
        // idle → hotkey 调 clear_recording)。若不复位,toggle 与实际录音态错位:
        // 下一次按空转成 StopRecording、再下一次才 StartRecording。
        // 坐实:clear_recording 后第一次完整按键周期即 StartRecording。
        let b = [rec(&[Key::F13], HotkeyMode::Toggle)];
        let mut m = MatcherState::new();
        m.process(down(Key::F13), &b);
        assert_eq!(
            m.process(up(Key::F13), &b),
            vec![HotkeyAction::StartRecording]
        );
        // 录音带外结束:复位 toggle 态。
        m.clear_recording();
        // 复位后应重新 StartRecording,而不是空转的 StopRecording。
        m.process(down(Key::F13), &b);
        assert_eq!(
            m.process(up(Key::F13), &b),
            vec![HotkeyAction::StartRecording]
        );
    }

    #[test]
    fn subset_record_toggle_shorter_than_panel_no_double_fire() {
        // record=[A] toggle 是 panel=[A,B] 的严格子集(bug 报告核心:record=右⌘、
        // panel=右⌘+右⌥)。录音路径走 longest_match 后,子集不再抢跑。
        let b = [rec(&[Key::A], HotkeyMode::Toggle), panel(&[Key::A, Key::B])];
        // 只按 A:record 是本周期最长赢家 → 仅 StartRecording。
        assert_eq!(
            run(&b, &[down(Key::A), up(Key::A)]),
            vec![HotkeyAction::StartRecording]
        );
        // 按 A+B(意图面板):panel 更长胜出 → 仅 OpenPanel,绝不 StartRecording。
        assert_eq!(
            run(&b, &[down(Key::A), down(Key::B), up(Key::B), up(Key::A)]),
            vec![HotkeyAction::OpenPanel]
        );
    }

    #[test]
    fn subset_panel_shorter_than_record_toggle_no_double_fire() {
        // panel=[A] 是 record=[A,B] toggle 的严格子集(方向反过来)。
        let b = [panel(&[Key::A]), rec(&[Key::A, Key::B], HotkeyMode::Toggle)];
        // 只按 A:panel 是本周期最长赢家 → 仅 OpenPanel。
        assert_eq!(
            run(&b, &[down(Key::A), up(Key::A)]),
            vec![HotkeyAction::OpenPanel]
        );
        // 按 A+B(意图录音):record 更长胜出 → 仅 StartRecording,绝不 OpenPanel。
        assert_eq!(
            run(&b, &[down(Key::A), down(Key::B), up(Key::B), up(Key::A)]),
            vec![HotkeyAction::StartRecording]
        );
    }

    #[test]
    fn subset_panel_shorter_than_record_hold_no_double_fire() {
        // record=[A,B] hold,panel=[A](子集)。A+B → 仅起停录音,无 OpenPanel。
        let b = [rec(&[Key::A, Key::B], HotkeyMode::Hold), panel(&[Key::A])];
        assert_eq!(
            run(&b, &[down(Key::A), down(Key::B), up(Key::B), up(Key::A)]),
            vec![HotkeyAction::StartRecording, HotkeyAction::StopRecording]
        );
    }

    #[test]
    fn equal_length_tie_breaks_to_earlier_registration() {
        // 两条等长绑定(均 2 键),末键 C 同时收满使 held 成为二者超集 → 平局按
        // 注册顺序,先注册的 record 胜,恰好一个动作,panel 不触发。
        let b = [
            rec(&[Key::A, Key::C], HotkeyMode::Toggle),
            panel(&[Key::B, Key::C]),
        ];
        assert_eq!(
            run(
                &b,
                &[
                    down(Key::A),
                    down(Key::B),
                    down(Key::C),
                    up(Key::C),
                    up(Key::B),
                    up(Key::A),
                ],
            ),
            vec![HotkeyAction::StartRecording]
        );
    }
}
