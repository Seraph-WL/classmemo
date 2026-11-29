import { describe, expect, it } from "vitest";
import { mergeTranscript, tailScrollLeft } from "./tail";

describe("mergeTranscript", () => {
  it("appends the unconfirmed tail after the confirmed final", () => {
    expect(mergeTranscript("今天张浩没交作业,", "王一诺主动")).toBe(
      "今天张浩没交作业,王一诺主动",
    );
  });

  it("partial only (no confirmed text yet)", () => {
    expect(mergeTranscript("", "今天")).toBe("今天");
  });

  it("final only (nothing pending)", () => {
    expect(mergeTranscript("已确认全文", "")).toBe("已确认全文");
  });

  it("two-sentence cumulative sequence does not duplicate the confirmed prefix", () => {
    // 复现多句去重回归:后端按 replace 语义下发。
    // 帧1:final 半句确认,partial 空。
    const final1 = "今天张浩没交作业。";
    expect(mergeTranscript(final1, "")).toBe("今天张浩没交作业。");
    // 帧2:final 不变,partial 是未确认尾部(不含已确认前缀)。
    expect(mergeTranscript(final1, "王一诺主动回答")).toBe(
      "今天张浩没交作业。王一诺主动回答",
    );
    // 帧3:final 替换为累计整段两句,partial 清空。
    const final3 = "今天张浩没交作业。王一诺主动回答问题。";
    const merged = mergeTranscript(final3, "");
    expect(merged).toBe("今天张浩没交作业。王一诺主动回答问题。");
    // 关键断言:确认前缀只出现一次,无重复拼接。
    const occurrences = merged.split("今天张浩没交作业").length - 1;
    expect(occurrences).toBe(1);
  });
});

describe("tailScrollLeft", () => {
  // 录音条尾部跟随——文本比容器窄/相等时不裁剪(0),更宽时钉
  // 在内容右端(scrollWidth - clientWidth),是垂直版
  // `scrollTop = scrollHeight` 钉底手法的水平版本。

  it("stays at 0 when content is narrower than the container (nothing to clip)", () => {
    expect(tailScrollLeft(300, 620)).toBe(0);
  });

  it("stays at 0 when content exactly fits the container", () => {
    expect(tailScrollLeft(620, 620)).toBe(0);
  });

  it("pins to the overflow amount once content is wider than the container", () => {
    expect(tailScrollLeft(900, 620)).toBe(280);
  });

  it("grows monotonically as more (Chinese, space-less) text is appended", () => {
    // 纯中文长句无空格,white-space:nowrap 不受影响——scrollWidth 只增不减。
    const container = 620;
    const widths = [400, 620, 850, 1200, 1600];
    const offsets = widths.map((w) => tailScrollLeft(w, container));
    for (let i = 1; i < offsets.length; i++) {
      expect(offsets[i]).toBeGreaterThanOrEqual(offsets[i - 1]);
    }
    // 最新一帧的裁剪量等于当时的真实溢出量,尾部始终贴着容器右边缘。
    expect(offsets[offsets.length - 1]).toBe(1600 - container);
  });

  it("never returns a negative value regardless of input", () => {
    expect(tailScrollLeft(0, 0)).toBe(0);
    expect(tailScrollLeft(0, 620)).toBe(0);
  });
});
