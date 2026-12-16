import { expect, it } from "vitest";
import { quickDates } from "./Today";

it("keeps the deadline on the local calendar across the new year", () => {
  expect(quickDates(new Date(2026, 11, 31, 23, 59))).toEqual([
    { label: "今天", value: "2026-12-31" },
    { label: "明天", value: "2027-01-01" },
    { label: "本周日", value: "2027-01-03" },
  ]);
});

it("never duplicates today or tomorrow on weekends", () => {
  for (const day of [2, 3]) {
    const dates = quickDates(new Date(2027, 0, day));
    expect(dates.map(d => d.label)).toEqual(["今天", "明天"]);
    expect(new Set(dates.map(d => d.value)).size).toBe(2);
  }
});
