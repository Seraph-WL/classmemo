import { expect, it } from "vitest";
import { activeHotwords, hotwordCollection, readHotwordGroups, splitHotwords, workspaceHotwords } from "@classmemo/shared";
import { applyHotwordEdit } from "./HotwordSettings";

const group = { id: "vocab", name: "物理", enabled: true, words: ["动量守恒", "李冉"] };
it("reads the old configuration shape and normalizes duplicate words without storing other fields", () => {
  const old = { hotword_groups: [{...group, readonly:false, words:[" 动量守恒 ", "李冉","动量守恒"]}], key:"private" };
  expect(readHotwordGroups(old.hotword_groups)).toEqual([group]);
  expect(splitHotwords("李冉，动量守恒 / 李冉\n张老师；相位")).toEqual(["李冉","动量守恒","张老师","相位"]);
  expect(workspaceHotwords(null).map(g => g.name)).toEqual(["学科词汇","课堂用语"]);
  expect(workspaceHotwords({id:"cfg", kind:"workstation",revision:1,updatedAt:"",data:{collection:hotwordCollection,value:[]}})).toEqual([]);
});
it("merges edits to different groups and refuses concurrent changes to the same group", () => {
  const other = {...group, id:"other", enabled:false, words:["停用词"]};
  const renamed = {...group, name:"物理术语"};
  expect(applyHotwordEdit([group, other], group.id, group, renamed)).toEqual([renamed, other]);
  expect(() => applyHotwordEdit([renamed, other], group.id, group)).toThrow("另一处修改");
  expect(activeHotwords([renamed, other], ["李冉", " 李冉 "])).toEqual(["李冉","动量守恒"]);
});
