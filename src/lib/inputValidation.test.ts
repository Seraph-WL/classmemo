import { describe, expect, it } from "vitest";
import { isBlankInput } from "./inputValidation";

describe("isBlankInput", () => {
  it("empty string is blank", () => expect(isBlankInput("")).toBe(true));
  it("whitespace-only string is blank", () => expect(isBlankInput("   ")).toBe(true));
  it("full-width space (U+3000) is also blank (JS trim() strips it)", () =>
    expect(isBlankInput("　")).toBe(true));
  it("value with content is not blank", () => expect(isBlankInput("张浩")).toBe(false));
  it("value surrounded by whitespace is not blank", () => expect(isBlankInput("  张浩  ")).toBe(false));
});
