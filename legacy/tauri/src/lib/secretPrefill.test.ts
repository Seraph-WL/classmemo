import { describe, expect, it } from "vitest";
import { shouldApplyPrefilledSecret, shouldPersistSecretOnAutoSave } from "./secretPrefill";

/**
 * `shouldApplyPrefilledSecret` 的行为表——见
 * `secretPrefill.ts` 顶部文档注释的竞态背景。这里只需要覆盖两个分支,
 * 因为函数本身就是一个布尔取反,重点是把"dirty 时必须跳过、否则必须套用"
 * 这条契约钉死,防止未来有人"顺手"改成别的条件(比如误加上 && 而不是替换)
 * 却没人发现。
 */
describe("shouldApplyPrefilledSecret", () => {
  it("returns false when the field was dirtied during the async prefill round-trip", () => {
    // 对应真实场景:用户在 revealSecret() 还没返回时就已经开始输入——
    // 绝不能让稍后落地的旧值覆盖用户刚打的字。
    expect(shouldApplyPrefilledSecret(true)).toBe(false);
  });

  it("returns true when the field stayed untouched for the whole round-trip", () => {
    // 对应正常场景:页面刚打开,用户还没碰这个输入框——预填值应该正常回显。
    expect(shouldApplyPrefilledSecret(false)).toBe(true);
  });
});

/**
 * 自动保存判定的行为表——见 `secretPrefill.ts` 顶部对 `shouldPersistSecret-
 * OnAutoSave` 的文档注释。三条分支钉死 ★铁律:
 * - dirty 且非空 → 写(用户确实粘了新密钥,失焦/离开 tab 时才落盘,不再要求
 *   手动点保存);
 * - 未 dirty → 绝不写(掩码 ●●● / 预填真值都以 dirty=false 落地,自动保存
 *   决不能覆盖真实密钥——这是本任务最重要的正确性属性);
 * - dirty 但空白 → 不写(清空 = 保持已存,不做清空即删除)。
 */
describe("shouldPersistSecretOnAutoSave", () => {
  it("persists when the field was genuinely modified and non-empty", () => {
    expect(shouldPersistSecretOnAutoSave(true, "sk-a-real-pasted-key")).toBe(true);
  });

  it("never persists an untouched field (the masked ●●● prefill must survive)", () => {
    // ★ 铁律:dirty=false 时哪怕框里有值(预填回来的真实密钥/掩码占位)也
    // 绝不写回——否则会把真实密钥覆盖掉,正是要杜绝的灾难。
    expect(shouldPersistSecretOnAutoSave(false, "sk-a-real-pasted-key")).toBe(false);
    expect(shouldPersistSecretOnAutoSave(false, "")).toBe(false);
  });

  it("does not persist a dirtied-but-blank field (清空=保持已存,不是删除)", () => {
    expect(shouldPersistSecretOnAutoSave(true, "")).toBe(false);
    expect(shouldPersistSecretOnAutoSave(true, "   ")).toBe(false);
  });
});
