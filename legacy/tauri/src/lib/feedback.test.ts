import { describe, expect, it } from "vitest";
import { buildFeedbackFormUrl, FEEDBACK_FORM_URL } from "./feedback";

describe("buildFeedbackFormUrl", () => {
  it("prefixes with the share URL and joins three prefill_<字段名>=<值> pairs with &", () => {
    const url = buildFeedbackFormUrl({ version: "0.2.1", os: "macOS", engine: "doubao" });
    expect(url).toBe(
      `${FEEDBACK_FORM_URL}?` +
        `prefill_${encodeURIComponent("应用版本")}=0.2.1&` +
        `prefill_${encodeURIComponent("操作系统")}=macOS&` +
        `prefill_${encodeURIComponent("当前引擎")}=doubao`,
    );
  });

  it("URL-encodes the Chinese field names themselves, not just the values", () => {
    const url = buildFeedbackFormUrl({ version: "0.2.1", os: "macOS", engine: "doubao" });
    // 字段名是中文,若忘记编码,原始汉字会直接出现在 URL 里。
    expect(url).not.toContain("应用版本");
    expect(url).not.toContain("操作系统");
    expect(url).not.toContain("当前引擎");
    expect(url).toContain("prefill_%E5%BA%94%E7%94%A8%E7%89%88%E6%9C%AC=");
  });

  it("URL-encodes values that contain spaces or Chinese characters", () => {
    const url = buildFeedbackFormUrl({
      version: "1.0",
      os: "Windows 11 中文版",
      engine: "sense_voice",
    });
    expect(url).toContain(encodeURIComponent("Windows 11 中文版"));
    expect(url).not.toMatch(/[一-鿿]/); // 编码后不应残留任何原始汉字
    expect(url).not.toContain(" "); // 空格必须被编码,不能原样出现在 URL 里
  });
});
