import { expect, it } from "vitest";
import { todoDeadline } from "../api";

it("distinguishes an elapsed local time from an all-day task", () => {
  const now = new Date(2026, 11, 2, 10, 30);
  expect(todoDeadline("2026-12-02T09:00", now)).toEqual({ overdue: true, label: "已逾期 · 今天 09:00" });
  expect(todoDeadline("2026-12-02", now)).toEqual({ overdue: false, label: "今天到期" });
  expect(todoDeadline("2026-12-02T11:00", now).label).toBe("今天到期 11:00");
  expect(todoDeadline("2026-12-01", now).overdue).toBe(true);
  expect(todoDeadline("bad", now)).toEqual({ overdue: false, label: "bad" });
});
