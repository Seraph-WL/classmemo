import { describe, it, expect } from "vitest";
import { clampTimePart, parseValue, composeValue, formatDisplayValue } from "./datePickerCore";

describe("clampTimePart", () => {
  it("剔除非数字、只取前两位", () => {
    expect(clampTimePart("9a", 23)).toBe("09");
    expect(clampTimePart("1234", 59)).toBe("12");
  });
  it("封顶到 max 并补两位", () => {
    expect(clampTimePart("99", 23)).toBe("23"); // 时封顶 23
    expect(clampTimePart("99", 59)).toBe("59"); // 分封顶 59
    expect(clampTimePart("7", 23)).toBe("07");
    expect(clampTimePart("0", 59)).toBe("00");
  });
  it("空/纯非数字返回空串(代表未设这一位)", () => {
    expect(clampTimePart("", 23)).toBe("");
    expect(clampTimePart("abc", 59)).toBe("");
  });
});

describe("parseValue", () => {
  it("仅日期:解析出本地 Date,时分为空", () => {
    const r = parseValue("2026-07-14");
    expect(r.date?.getFullYear()).toBe(2026);
    expect(r.date?.getMonth()).toBe(6); // 0-based:7 月
    expect(r.date?.getDate()).toBe(14);
    expect(r.hour).toBe("");
    expect(r.minute).toBe("");
  });
  it("带时间:解析出时/分", () => {
    const r = parseValue("2026-07-14 09:05");
    expect(r.date?.getDate()).toBe(14);
    expect(r.hour).toBe("09");
    expect(r.minute).toBe("05");
  });
  it("null / 格式不符 → 未选", () => {
    for (const v of [null, "", "2026/07/14", "not-a-date", "2026-7-4"]) {
      expect(parseValue(v)).toEqual({ date: undefined, hour: "", minute: "" });
    }
  });
});

describe("composeValue", () => {
  const d = new Date(2026, 6, 14); // 本地 2026-07-14
  it("无日期 → null", () => {
    expect(composeValue(undefined, "09", "05")).toBeNull();
  });
  it("时为空 → 仅日期(向后兼容)", () => {
    expect(composeValue(d, "", "")).toBe("2026-07-14");
  });
  it("时非空、分为空 → 补 00", () => {
    expect(composeValue(d, "09", "")).toBe("2026-07-14 09:00");
  });
  it("时分齐全", () => {
    expect(composeValue(d, "18", "30")).toBe("2026-07-14 18:30");
  });
  it("与 parseValue 往返一致(仅日期 / 带时间)", () => {
    for (const v of ["2026-07-14", "2026-07-14 18:30"]) {
      const p = parseValue(v);
      expect(composeValue(p.date, p.hour, p.minute)).toBe(v);
    }
  });
});

describe("formatDisplayValue", () => {
  it("带时间:省年份显示 MM-DD HH:MM", () => {
    expect(formatDisplayValue("2026-07-14 09:05")).toBe("07-14 09:05");
  });
  it("仅日期:原样显示", () => {
    expect(formatDisplayValue("2026-07-14")).toBe("2026-07-14");
  });
});
