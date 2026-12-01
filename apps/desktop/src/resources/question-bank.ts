import type { QuestionData } from "@classmemo/shared";
import type { ResourceSelection } from "./model";

const types: Record<string, QuestionData["type"]> = {
  single: "single",
  multiple: "multiple",
  short: "short",
  fill: "fill",
  essay: "essay",
  单选题: "single",
  多选题: "multiple",
  简答题: "short",
  填空题: "fill",
  论述题: "essay",
};
const levels: Record<string, QuestionData["difficulty"]> = {
  easy: "easy",
  medium: "medium",
  hard: "hard",
  基础: "easy",
  适中: "medium",
  进阶: "hard",
};
const columns = {
  stem: "题干",
  type: "题型",
  options: "选项",
  answer: "答案",
  explanation: "解析",
  subject: "学科",
  grade: "年级",
  knowledgePoints: "知识点",
  source: "来源",
  difficulty: "难度",
};

function parseCsv(text: string): Record<string, string>[] {
  const lines: string[][] = [];
  let fields: string[] = [],
    field = "",
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (quoted || !field) quoted = !quoted;
      else field += c;
    } else if (c === "," && !quoted) {
      fields.push(field);
      field = "";
    } else if ((c === "\r" || c === "\n") && !quoted) {
      if (c === "\r" && text[i + 1] === "\n") i++;
      fields.push(field);
      if (fields.some((v) => v.trim())) lines.push(fields);
      fields = [];
      field = "";
    } else field += c;
  }
  if (quoted) throw new Error("CSV 存在未闭合的双引号。");
  fields.push(field);
  if (fields.some((v) => v.trim())) lines.push(fields);
  const header = lines.shift()?.map((v) => v.trim()) || [];
  if (
    new Set(header).size !== header.length ||
    !(header.includes("stem") || header.includes("题干"))
  )
    throw new Error("CSV 首行需包含题干（stem）字段，各列名称应唯一。");
  return lines.map((cells, index) => {
    if (cells.length !== header.length)
      throw new Error("CSV 第 " + (index + 2) + " 行的列数与表头不一致。");
    return Object.fromEntries(header.map((key, i) => [key, cells[i]]));
  });
}
const toText = (v: unknown) =>
  typeof v === "number" || typeof v === "string" ? String(v) : "";
function toList(value: unknown, split: RegExp): string[] {
  if (typeof value === "string")
    return value
      .split(split)
      .map((v) => v.trim())
      .filter(Boolean);
  return Array.isArray(value)
    ? value
        .map(toText)
        .map((v) => v.trim())
        .filter(Boolean)
    : [];
}
export function parseBank(
  text: string,
  filename: string,
  selection: ResourceSelection,
): QuestionData[] {
  const clean = text.replace(/^\uFEFF/, "");
  let rows: unknown;
  if (/\.csv$/i.test(filename)) rows = parseCsv(clean);
  else {
    let json;
    try {
      json = JSON.parse(clean);
    } catch {
      throw new Error("JSON 格式无效，请核对双引号、逗号和公式中的反斜线。");
    }
    const first = Array.isArray(json) ? json[0] : json;
    if (first && typeof first === "object" && "question_type" in first && "image" in first && !("stem" in first))
      throw new Error("这是知题记录。请返回并选择「知题数据目录」，一起读取题目、配图和所属试卷。");
    rows = Array.isArray(json) ? json : json?.questions;
  }
  if (!Array.isArray(rows) || !rows.length || rows.length > 500)
    throw new Error(
      "一份题库须包含 1 至 500 道题，请使用数组或含 questions 数组的 JSON。",
    );
  return rows.map((raw, index) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
      throw new Error("第 " + (index + 1) + " 题的格式不正确。");
    const get = (key: keyof typeof columns) => raw[key] ?? raw[columns[key]];
    const stem = toText(get("stem")).trim();
    if (!stem) throw new Error("第 " + (index + 1) + " 题缺少题干。");
    const options = toList(get("options"), /\||\n/);
    const answer = get("answer");
    const type = toText(get("type"));
    if (type && !types[type])
      throw new Error("第 " + (index + 1) + " 题型无法识别：" + type);
    return {
      stem,
      type: types[type] || (options.length ? "single" : "short"),
      options,
      answer: Array.isArray(answer)
        ? answer.map(toText).join("、")
        : toText(answer),
      explanation: toText(get("explanation")),
      subject: toText(get("subject")) || selection.subject,
      grade: toText(get("grade")) || selection.grade,
      knowledgePoints: toList(get("knowledgePoints"), /[,，、|\n]/),
      source: toText(get("source")) || filename,
      difficulty: levels[toText(get("difficulty"))] || "medium",
      reviewed: false,
    };
  });
}
