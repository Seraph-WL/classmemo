import { describe, expect, it } from "vitest";
import { commitFromInput, commitPaste, splitWords } from "./hotwords";

// 与 Rust `src-tauri/src/hotwords.rs` 的 split_words 测试一一对应,锁住两侧
// 分词规则(空格类/半角逗号/顿号/半角分号/斜杠)一致。
describe("splitWords", () => {
  it("splits on whitespace and all delimiters", () => {
    expect(splitWords("张浩 小浩,王一诺、一诺;诺诺/李明")).toEqual([
      "张浩",
      "小浩",
      "王一诺",
      "一诺",
      "诺诺",
      "李明",
    ]);
  });

  it("splits on tabs and newlines as whitespace", () => {
    expect(splitWords("作业\t打卡\n绘本")).toEqual(["作业", "打卡", "绘本"]);
  });

  it("collapses runs of delimiters", () => {
    expect(splitWords("作业,,  、;/打卡")).toEqual(["作业", "打卡"]);
  });

  it("trims and drops empties", () => {
    expect(splitWords("  作业  ,  ,打卡  ")).toEqual(["作业", "打卡"]);
    expect(splitWords("")).toEqual([]);
    expect(splitWords("   ")).toEqual([]);
  });

  it("dedups preserving first occurrence order", () => {
    expect(splitWords("作业 打卡 作业 绘本 打卡")).toEqual(["作业", "打卡", "绘本"]);
  });

  it("passes a single word with no delimiter through", () => {
    expect(splitWords("张浩")).toEqual(["张浩"]);
  });

  it("does NOT split on fullwidth Chinese punctuation (，／；ARE NOT delimiters)", () => {
    // 设计稿正则 /[,,、;;\/\s]+/ 里的两个逗号/两个分号都是半角 ASCII 重复,
    // 不含全角标点——这里锁住"没有误把全角符号当分隔符"这条真实规则。
    expect(splitWords("张浩，小浩／王一诺；诺诺")).toEqual(["张浩，小浩／王一诺；诺诺"]);
  });
});

// 镜像设计稿 commitWords(inp, flushAll) 的 DOM 交互语义。
describe("commitFromInput", () => {
  it("oninput (flushAll=false): commits completed words, keeps the trailing partial token as rest", () => {
    expect(commitFromInput("张浩,小浩", false)).toEqual({ words: ["张浩"], rest: "小浩" });
  });

  it("oninput: a trailing delimiter commits everything, rest is empty", () => {
    expect(commitFromInput("张浩,小浩,", false)).toEqual({ words: ["张浩", "小浩"], rest: "" });
  });

  it("oninput: no delimiter yet keeps the whole value as rest, no words committed", () => {
    expect(commitFromInput("张浩", false)).toEqual({ words: [], rest: "张浩" });
  });

  it("oninput: batch paste with multiple delimiters commits all completed words", () => {
    expect(commitFromInput("张浩 小浩、王一诺;诺诺/李明,陈思雨", false)).toEqual({
      words: ["张浩", "小浩", "王一诺", "诺诺", "李明"],
      rest: "陈思雨",
    });
  });

  it("Enter (flushAll=true): flushes the trailing partial token too, rest is always empty", () => {
    expect(commitFromInput("张浩,小浩", true)).toEqual({ words: ["张浩", "小浩"], rest: "" });
  });

  it("Enter on an empty input commits nothing", () => {
    expect(commitFromInput("", true)).toEqual({ words: [], rest: "" });
  });

  it("does not dedup within a single commit call (caller's responsibility against existing group words)", () => {
    expect(commitFromInput("张浩,张浩,", false)).toEqual({ words: ["张浩", "张浩"], rest: "" });
  });
});

// 粘贴与打字区别对待——粘贴事件全量提交所有词(含最后一个,
// 粘贴内容天然完整);打字仍保留尾段等分隔符/Enter。两条路径都从
// `commitFromInput` 派生,这里专门按"意图"(paste vs typing)分别断言,
// 而不仅是参数字面量层面的 true/false。
describe("commitPaste", () => {
  it("commits every token from pasted text, including the trailing one with no delimiter after it", () => {
    // 与 typing(`commitFromInput(_, false)`)对同一段文本的处理对比:打字路径
    // 会把 "李明" 留在 rest 里(见上面 commitFromInput 的同款输入),粘贴路径
    // 必须把它也一并提交——这是两条路径行为分叉的核心断言。
    const raw = "张浩 小浩、王一诺;诺诺/李明";
    expect(commitFromInput(raw, false).rest).toBe("李明"); // typing: 尾段被留住
    expect(commitPaste(raw)).toEqual(["张浩", "小浩", "王一诺", "诺诺", "李明"]); // paste: 全量提交
  });

  it("commits a single pasted word with no delimiter at all (still fully committed, not held as a partial fragment)", () => {
    expect(commitFromInput("张浩", false)).toEqual({ words: [], rest: "张浩" }); // typing: 不提交
    expect(commitPaste("张浩")).toEqual(["张浩"]); // paste: 直接提交
  });

  it("pasting an empty string commits nothing", () => {
    expect(commitPaste("")).toEqual([]);
  });

  it("does not dedup within a single paste (mirrors commitFromInput's contract)", () => {
    expect(commitPaste("张浩,张浩,王五")).toEqual(["张浩", "张浩", "王五"]);
  });
});
