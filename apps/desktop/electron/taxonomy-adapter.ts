import { taxonomySubjects, type TaxonomyQuestion, type TaxonomySubject, type TaxonomyTopic } from "@classmemo/shared";

type Row = Record<string, unknown>;
function object(value: unknown): Row {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("数据条目格式不符。");
  return value as Row;
}
function string(value: unknown, max = 5000): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw Error("数据字段缺失或超出长度。");
  return value.trim();
}
function array(value: unknown): unknown[] {
  if (!Array.isArray(value) || value.length > 120000) throw Error("数据列表格式不符。");
  return value;
}
function id(value: unknown) {
  const text = string(value, 100);
  if (!/^[a-zA-Z0-9_-]+$/.test(text)) throw Error("知识点或题目标识无效。");
  return text;
}
const gradeNames = ["一年级", "二年级", "三年级", "四年级", "五年级", "六年级", "七年级", "八年级", "九年级"];

export function adaptTaxonomy(subject: TaxonomySubject, topicJson: unknown, edgesJson: unknown, questionJson: unknown) {
  const allTopics = new Map<string, string>();
  const byId = new Map<string, TaxonomyTopic>();
  for (const input of array(topicJson)) {
    const row = object(input), key = id(row.id), name = string(row.name);
    if (allTopics.has(key)) throw Error("知识点编号重复。");
    allTopics.set(key, name);
    if ((row.subject ?? "math") !== subject) continue;
    const grade = Number(row.grade);
    if (!Number.isInteger(grade) || grade < 1 || grade > 30) throw Error("年级字段无效。");
    const topic: TaxonomyTopic = {
      id: key, name, stage: grade <= 6 ? "小学" : grade <= 9 ? "初中" : "高中",
      grade: gradeNames[grade - 1] || "高中", chapter: string(row.chapter), domain: string(row.domain),
      volume: grade <= 9 ? ({ 上: "上册", 下: "下册", 全: "全册" }[String(row.semester)] || "") : "",
      description: string(row.description), mastery: array(row.mastery_criteria).map(v => string(v)),
      standards: array(row.standards ?? []).map(value => {
        const ref = object(value);
        return string(ref.id) + (ref.confidence === "inferred" ? "（上游推定）" : "");
      }), prerequisites: [],
    };
    byId.set(key, topic);
  }
  for (const input of array(edgesJson)) {
    const edge = object(input), topic = byId.get(id(edge.topicId));
    if (!topic) continue;
    const key = id(edge.prerequisiteId), name = allTopics.get(key);
    if (!name) throw Error("先修关系引用了缺失的知识点。");
    topic.prerequisites.push({ id: key, name, strength: string(edge.strength, 32) });
  }
  const seen = new Set<string>();
  const questions: TaxonomyQuestion[] = array(questionJson).map(input => {
    const row = object(input), key = id(row.id), topicId = id(row.topicId);
    if (seen.has(key) || !byId.has(topicId)) throw Error("题目标识重复或知识点不属于当前学科。");
    seen.add(key);
    if (!["basic", "standard", "advanced", "challenge"].includes(String(row.difficulty)) ||
        !["choice", "short", "numeric", "self"].includes(String(row.type))) throw Error("题型或难度需要新版适配。");
    const figures: TaxonomyQuestion["figures"] = [];
    const addFigure = (value: unknown, label: string) => {
      if (value === undefined) return;
      const svg = string(value, 100000);
      if (!svg.startsWith("<svg") || !svg.endsWith("</svg>")) throw Error("题目配图格式不符。");
      figures.push({ label, svg });
    };
    addFigure(row.figure, "题图");
    const answer = string(row.answer);
    const options = row.type === "choice" ? array(row.choices).map((input, i) => {
      const choice = object(input), letter = String.fromCharCode(65 + i);
      if (choice.key !== letter) throw Error("选择题选项编号不连续。");
      addFigure(choice.figure, "选项 " + letter);
      return row.hideChoiceText ? "见选项图 " + letter : string(choice.text);
    }) : undefined;
    if (options && (options.length < 2 || options.length > 8 || !options[answer.charCodeAt(0) - 65] ||
        !/^[A-H]$/.test(answer))) throw Error("选择题参考答案与选项不匹配。");
    const equivalents = Array.isArray(row.accept) ? row.accept.map(v => string(v)) : [];
    return { id: key, topicId, stem: string(row.prompt), answer, options, figures,
      type: row.type === "choice" ? "single" : row.type === "numeric" ? "fill" : "short",
      explanation: [string(row.explanation), equivalents.length ? "等价答案：" + equivalents.join("、") : "",
        row.unordered ? "多个答案的顺序不限。" : ""].filter(Boolean).join("\n"),
      difficulty: row.difficulty === "basic" ? "easy" : row.difficulty === "standard" ? "medium" : "hard" };
  });
  if (!byId.size || !questions.length) throw Error(taxonomySubjects[subject] + "数据为空。");
  return { topics: [...byId.values()], questions };
}
