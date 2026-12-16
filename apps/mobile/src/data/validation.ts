type Data = Record<string, any>;
const bytes = (value: string) => new TextEncoder().encode(value).length;
export function validateDate(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw new Error("日期必须是YYYY-MM-DD");
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  )
    throw new Error("日期必须是有效的YYYY-MM-DD日历日期");
}
export function object(value: unknown): Data {
  if (!value || Array.isArray(value) || typeof value !== "object")
    throw new Error("需要JSON对象");
  return value as Data;
}
export function text(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim())
    throw new Error(`${field}不能为空`);
  return value;
}
export function validateId(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[-a-zA-Z0-9_]{1,128}$/.test(value))
    throw new Error("标识格式无效");
}
const normalizedField = (key: string) => key.replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
const credentialField = (key: string) => [
  "apikey", "apikeys", "password", "passwords", "secret", "secretkey",
  "privatekey", "secretaccesskey", "accesskey", "accesskeyid", "clientsecret",
  "passphrase", "authorization", "token", "accesstoken", "refreshtoken",
  "credential", "credentials",
].includes(normalizedField(key));
const pathField = (key: string) => ["path", "audiopath", "filepath", "modelpath", "absolutepath", "localpath"].includes(normalizedField(key));
const localPath = (value: string) => /^(?:\/|\\\\|~[/\\]|[A-Za-z]:[/\\]|file:)/i.test(value.trimStart());

function safe(value: any, depth = 0, extension = false): void {
  if (depth > 32) throw new Error("数据层级过深");
  if (Array.isArray(value)) {
    for (const v of value) safe(v, depth + 1, extension);
    return;
  }
  if (extension) {
    if (typeof value === "string" && localPath(value)) throw new Error("业务数据不能包含本机文件路径");
    if (value !== null && !["object", "string", "number", "boolean"].includes(typeof value))
      throw new Error("工作台值必须是JSON");
    if (typeof value === "number" && !Number.isFinite(value)) throw new Error("工作台值必须是JSON");
    if (value && typeof value === "object" && ![Object.prototype, null].includes(Object.getPrototypeOf(value)))
      throw new Error("工作台值必须是JSON");
  }
  if (!value || typeof value !== "object") return;
  for (const [key, v] of Object.entries(value)) {
    if (credentialField(key))
      throw new Error("业务数据不能包含模型或同步秘密");
    if (pathField(key) && v !== null && (extension || (typeof v === "string" && localPath(v))))
      throw new Error("业务数据不能包含本机文件路径");
    safe(v, depth + 1, extension);
  }
}
export function validateData(kind: string, value: unknown): Data {
  const d = object(value);
  if (bytes(JSON.stringify(d)) > 2 * 1024 * 1024)
    throw new Error("单个实体内容过大");
  safe(d, 0, kind === "workstation");
  const string = (key: string, required = false) => {
    if (d[key] == null && !required) return;
    if (
      typeof d[key] !== "string" ||
      bytes(d[key]) > 1000000 ||
      (required && !d[key].trim())
    )
      throw new Error(`${key}必须是${required ? "非空" : ""}文本且不超过1MB`);
  };
  const array = (key: string, required = false) => {
    if (d[key] == null && !required) return;
    if (
      !Array.isArray(d[key]) ||
      d[key].length > 10000 ||
      !d[key].every((v: unknown) => typeof v === "string" && bytes(v) <= 10000)
    )
      throw new Error(`${key}必须是有界的文本数组`);
  };
  const boolean = (key: string, required = false) => {
    if (d[key] == null && !required) return;
    if (typeof d[key] !== "boolean") throw new Error(`${key}必须是布尔值`);
  };
  const number = (key: string, required = false, min = 0) => {
    if (d[key] == null && !required) return;
    if (typeof d[key] !== "number" || !Number.isFinite(d[key]) || d[key] < min)
      throw new Error(`${key}数值无效`);
  };
  const oneOf = (key: string, values: string[], required = false) => {
    if (d[key] == null && !required) return;
    if (!values.includes(d[key])) throw new Error(`${key}选项无效`);
  };
  const date = () => {
    validateDate(d.date);
  };
  for (const key of [
    "classId",
    "studentId",
    "recordId",
    "eventId",
    "paperId",
    "assessmentId",
    "attachmentId",
  ])
    if (d[key] != null) validateId(d[key]);
  for (const key of [
    "classIds",
    "studentIds",
    "attachmentIds",
    "figureAttachmentIds",
    "answerFigureAttachmentIds",
    "summarySources",
    "wrongQuestionIds",
  ])
    if (d[key] != null) {
      array(key);
      d[key].forEach(validateId);
    }
  switch (kind) {
    case "workstation":
      if (d.namespace !== "teacher-workbench-v3") throw new Error("工作台命名空间无效");
      for (const [field, limit] of [["collection", 128], ["key", 512]] as const) {
        const value = text(d[field], field);
        if (bytes(value) > limit || credentialField(value) || pathField(value))
          throw new Error(`工作台${field}无效`);
      }
      if (!Object.prototype.hasOwnProperty.call(d, "value")) throw new Error("工作台value必须存在");
      if (Object.keys(d).some((key) => !["namespace", "collection", "key", "value", "classId", "studentId", "attachmentIds"].includes(key)))
        throw new Error("工作台实体包含未知封装字段");
      break;
    case "class":
      string("name", true);
      boolean("archived");
      number("seatColumns", false, 1);
      break;
    case "student":
      string("name", true);
      array("classIds", true);
      array("aliases");
      boolean("focused");
      number("seat");
      break;
    case "record":
      if (typeof d.text !== "string") throw new Error("原始文字必须是文本");
      oneOf("source", ["text", "recording", "import"], true);
      oneOf("status", ["draft", "pending", "confirmed"], true);
      number("duration");
      break;
    case "event":
      string("summary", true);
      array("tags");
      oneOf("severity", ["low", "mid", "high"]);
      oneOf("sentiment", ["positive", "neutral", "negative"]);
      break;
    case "todo":
      string("content", true);
      boolean("done", true);
      break;
    case "question":
      string("stem", true);
      if (typeof d.answer !== "string") throw new Error("答案必须是文本");
      oneOf("type", ["single", "multiple", "fill", "short", "essay"], true);
      array("options");
      array("knowledgePoints");
      oneOf("difficulty", ["easy", "medium", "hard"]);
      boolean("reviewed");
      break;
    case "paper":
      string("title", true);
      if (!Array.isArray(d.items) || d.items.length > 1000)
        throw new Error("试卷题目数组无效");
      for (const item of d.items) {
        validateId(item.questionId);
        if (
          typeof item.points !== "number" ||
          !Number.isFinite(item.points) ||
          item.points < 0
        )
          throw new Error("题目分值无效");
        if (item.question !== undefined) validateData("question", item.question);
      }
      number("duration");
      break;
    case "lesson":
      string("title", true);
      date();
      oneOf("status", ["planned", "completed"], true);
      break;
    case "assessment":
      string("title", true);
      date();
      number("maxScore", true, 2.2250738585072014e-308);
      break;
    case "score":
      validateId(d.assessmentId);
      validateId(d.studentId);
      number("score", true);
      number("maxScore", false, 2.2250738585072014e-308);
      if (d.maxScore !== undefined && d.score > d.maxScore)
        throw new Error("成绩超过满分");
      boolean("reviewed");
      break;
    case "attendance":
      validateId(d.classId);
      date();
      for (const [id, status] of Object.entries(object(d.students))) {
        validateId(id);
        if (!["present", "absent", "late", "leave"].includes(status as string))
          throw new Error("出勤状态无效");
      }
      break;
    default:
      throw new Error("未知实体类型");
  }
  for (const key of [
    "title",
    "note",
    "subject",
    "grade",
    "number",
    "summaryAt",
    "transcript",
    "providerId",
    "candidateName",
    "occurredAt",
    "dueAt",
    "comment",
    "explanation",
    "instructions",
    "objectives",
    "content",
    "startTime",
    "endTime",
  ])
    string(key);
  return d;
}
