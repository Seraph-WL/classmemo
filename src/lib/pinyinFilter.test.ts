import { describe, it, expect } from "vitest";
import { filterStudents } from "./pinyinFilter";

const list = [
  { name: "张浩", pinyin: "zhanghao", aliases: ["小浩"] },
  { name: "王一诺", pinyin: "wangyinuo", aliases: ["诺诺", "一诺妈妈"] },
];

describe("filterStudents", () => {
  it("matches by name", () => expect(filterStudents(list, "张").length).toBe(1));
  it("matches by pinyin", () => expect(filterStudents(list, "wangyi")[0].name).toBe("王一诺"));
  it("matches by alias", () => expect(filterStudents(list, "诺诺")[0].name).toBe("王一诺"));
  it("empty keyword returns all", () => expect(filterStudents(list, "  ").length).toBe(2));
  it("no match returns empty", () => expect(filterStudents(list, "赵六").length).toBe(0));
});
