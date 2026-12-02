import { strict as assert } from "node:assert";
import { test } from "node:test";
import { formatDate } from "./date";

test("uses Chinese calendar labels and keeps date-only deadlines on their calendar day", () => {
  assert.equal(formatDate(new Date(2026, 11, 2), { weekday: true }), "12月2日 星期三");
  assert.equal(formatDate("2024-02-29"), "2月29日");
  assert.equal(formatDate("2026-12-02T20:00:00"), "12月2日");
  assert.equal(formatDate("invalid"), "未设置");
  assert.equal(formatDate(), "未设置");
});
