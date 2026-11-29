import mainland from "../../../../packages/shared/src/mainland-textbooks.json";
import references from "../../../../packages/shared/src/curriculum-downloads.json";
import publisherBooks from "./textbooks.json";
import checkedOnline from "./checked-publisher-books.json";
import type { Extension, LibraryResource, ResourceSelection, Stage } from "./model";

export type BookAccess = "本机 PDF" | "出版社在线";
export interface BookEntry {
  key: string;
  title: string;
  stage: Stage;
  subject: string;
  grade: string;
  edition: string;
  volume: string;
  publisher: string;
  sourceUrl: string;
  release: string;
  usage: string;
  access: BookAccess;
  region: "内地" | "其他地区";
  pages?: number;
  bytes?: number;
  downloadId?: string;
  bookUrl?: string;
  kind: "学生用书" | "教学资料" | "课程标准";
}
export const mainlandBooks: BookEntry[] = mainland.map((file) => ({
  key: file.id + "-" + file.stages[0],
  title: file.title,
  stage: file.stages[0] as Stage,
  subject: file.subjects[0],
  grade: file.grade,
  edition: file.edition,
  volume: file.volume,
  publisher: file.publisher,
  sourceUrl: file.sourceUrl,
  release: file.release,
  usage: file.usage,
  access: "本机 PDF",
  region: "内地",
  pages: file.pages,
  bytes: file.bytes,
  downloadId: file.id,
  kind: "学生用书",
}));
const checkedPages = new Map(
  checkedOnline.map((item) => [item.url, item.pageCount]),
);
export const pepBooks: BookEntry[] = publisherBooks.map((book) => ({
  key: book.url,
  title: book.title,
  stage: book.stage as Stage,
  subject: book.subject,
  grade: book.grade,
  volume: book.volume,
  edition: book.title.includes("（A版）")
    ? "人教A版"
    : book.title.includes("（B版）")
      ? "人教B版"
      : "人教版",
  publisher: "人民教育出版社",
  sourceUrl: "https://jc.pep.com.cn/",
  bookUrl: book.url,
  release: "",
  usage: "",
  access: "出版社在线",
  region: "内地",
  pages: checkedPages.get(book.url),
  kind: "学生用书",
}));
export const curriculumReferences: BookEntry[] = references.flatMap((file) =>
  file.stages.flatMap((stage) =>
    file.subjects.map((subject) => ({
      key: file.subjects.length > 1
        ? [file.id, stage, subject].join("-")
        : [file.id, stage].join("-"),
      title: file.title,
      stage: stage as Stage,
      subject,
      grade: file.grade,
      publisher: file.publisher,
      sourceUrl: file.sourceUrl,
      edition: file.publisher,
      volume: "",
      release: "",
      usage: "",
      access: "本机 PDF" as const,
      bytes: file.bytes,
      downloadId: file.id,
      region:
        file.kind === "课程标准" ? ("内地" as const) : ("其他地区" as const),
      kind:
        file.kind === "学生用书"
          ? ("学生用书" as const)
          : file.kind === "课程标准"
            ? ("课程标准" as const)
            : ("教学资料" as const),
    })),
  ),
);
export function findLocalBook(book: BookEntry, library: Extension<LibraryResource>[]) {
  if (!book.downloadId) return;
  const current = library.find((row) => row.data.key === book.key);
  // Earlier versions saved shared arts standards under the stage and a single teaching subject.
  const legacyKey = book.downloadId + "-" + book.stage;
  if (current || legacyKey === book.key) return current;
  return library.find((row) =>
    row.data.key === legacyKey && row.data.value.subject === book.subject,
  );
}

export function matchesResourceText(query: string, values: (string | undefined)[]) {
  const content = values.filter(Boolean).join(" ").toLocaleLowerCase();
  return query.trim().toLocaleLowerCase().split(/\s+/).every(term => content.includes(term));
}

export function matchBooks(
  books: BookEntry[],
  selection: ResourceSelection,
  options: {
    all: boolean;
    query: string;
    grade: string;
    edition: string;
    access: string;
  },
) {
  const rank = (item: BookEntry) =>
    (item.stage === selection.stage ? 4 : 0) +
    (item.subject === selection.subject ? 8 : 0) +
    (item.grade === selection.grade ? 3 : 0) +
    (item.volume === selection.volume ? 1 : 0);
  return books
    .filter(
      (book) =>
        (options.all ||
          (book.stage === selection.stage &&
            book.subject === selection.subject)) &&
        (!options.grade || book.grade === options.grade) &&
        (!options.edition || book.edition === options.edition) &&
        (!options.access || book.access === options.access) &&
        matchesResourceText(options.query, [
          book.title, book.subject, book.grade, book.volume, book.edition, book.publisher, book.release,
        ]),
    )
    .sort(
      (a, b) =>
        rank(b) - rank(a) ||
        Number(!!b.downloadId) - Number(!!a.downloadId) ||
        a.title.localeCompare(b.title, "zh-CN", { numeric: true }),
    );
}
