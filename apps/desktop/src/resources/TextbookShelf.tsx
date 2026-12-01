import { useState } from "react";
import { BookOpen, Download, ExternalLink } from "lucide-react";
import { bridge } from "../api";
import {
  Button,
  Field,
  InlineError,
  Pagination,
  Panel,
} from "../components/ui";
import { useOperation } from "../hooks";
import type { LocalReader } from "./Library";
import {
  storeResource,
  teachingRange,
  type Extension,
  type LibraryResource,
  type ResourceSelection,
} from "./model";
import {
  mainlandBooks,
  pepBooks,
  curriculumReferences,
  matchBooks,
  matchesResourceText,
  findLocalBook,
  type BookEntry,
} from "./textbook-model";

type LibraryRow = Extension<LibraryResource>;
const localBooks = [...mainlandBooks, ...pepBooks];
const otherRegion = curriculumReferences.filter(
  (item) => item.region === "其他地区",
);
const standards = curriculumReferences.filter(
  (item) => item.kind === "课程标准",
);
const pageSize = 6;

function BookTile({
  book,
  installed,
  busy,
  disabled,
  error,
  onRead,
}: {
  book: BookEntry;
  installed: boolean;
  busy: boolean;
  disabled: boolean;
  error?: string;
  onRead: () => void;
}) {
  const source = useOperation();
  const detail = [book.publisher, book.release].filter(Boolean).join(" · ");
  const label = installed
    ? "阅读本机教材"
    : book.bookUrl
      ? "阅读出版社原版"
      : "下载并阅读";
  const availability = installed ? "已存本机" : book.bookUrl
    ? (book.pages ? "已核对正文页数" : "出版社目录收录")
    : "可下载 PDF";
  return (
    <article className="textbook-tile">
      <div className="textbook-facts">
        <span>
          {book.stage} · {book.subject}
        </span>
        <span>{availability}</span>
      </div>
      <h3>{book.title}</h3>
      <p>{detail}</p>
      <p>
        {[
          book.grade || book.stage + "通用",
          book.volume,
          book.pages && book.pages + " 页",
          book.bytes && (book.bytes / 1048576).toFixed(1) + " MiB",
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {book.bookUrl && <p>联网阅读，出版方可能要求手动验证。</p>}
      {book.usage && <p>{book.usage}</p>}
      <div className="button-group">
        <Button
          small
          icon={book.bookUrl || installed ? BookOpen : Download}
          busy={busy}
          disabled={disabled}
          onClick={onRead}
        >
          {label}
        </Button>
        <Button
          small
          tone="ghost"
          icon={ExternalLink}
          onClick={() =>
            void source.run(() => bridge().openExternal(book.sourceUrl))
          }
        >
          {book.bookUrl ? "出版社目录" : "原始发布页"}
        </Button>
      </div>
      <InlineError error={error || source.error} />
    </article>
  );
}

export function TextbookShelf({
  selection,
  library,
  onSaved,
  onRead,
}: {
  selection: ResourceSelection;
  library: LibraryRow[];
  onSaved: () => void;
  onRead: (view: LocalReader) => void;
}) {
  const [all, setAll] = useState(false),
    [query, setQuery] = useState(""),
    [grade, setGrade] = useState(""),
    [edition, setEdition] = useState(""),
    [access, setAccess] = useState("");
  const [region, setRegion] = useState("内地"),
    [page, setPage] = useState(0),
    [pending, setPending] = useState("");
  const op = useOperation();
  const platform = useOperation();
  const books = region === "香港" ? otherRegion : localBooks;
  const scoped = books.filter(
    (b) =>
      all || (b.stage === selection.stage && b.subject === selection.subject),
  );
  const options = { all, query, grade, edition, access };
  const filtered = matchBooks(books, selection, options);
  const current = Math.min(
    page,
    Math.max(0, Math.ceil(filtered.length / pageSize) - 1),
  );
  const owned = library.filter(
    (row) =>
      row.data.value.type === "textbook" &&
      row.data.value.attachmentIds.length &&
      (all ||
        (row.data.value.stage === selection.stage &&
          row.data.value.subject === selection.subject)) &&
      matchesResourceText(query, [
        row.data.value.title, row.data.value.source, row.data.value.grade,
        row.data.value.subject, row.data.value.edition, row.data.value.volume,
      ]),
  );
  const selectedStandards = standards.filter(
    (file) =>
      file.subject === selection.subject && file.stage === selection.stage,
  );
  const local = (book: BookEntry) => findLocalBook(book, library);
  function changeRegion(next: string) {
    setRegion(next);
    setGrade("");
    setEdition("");
    setAccess("");
    setPage(0);
  }
  async function read(book: BookEntry) {
    setPending(book.key);
    if (book.bookUrl) {
      const open = bridge().openPublisherBook;
      if (!open) throw Error("当前工作台未连接出版社阅读器。");
      await open(book.bookUrl);
      return;
    }
    let row = local(book);
    if (!row) {
      const fetch = bridge().downloadOfficialPaper;
      if (!fetch || !book.downloadId)
        throw Error("当前工作台未连接原件下载。");
      const attachment = await fetch(book.downloadId);
      row = await storeResource(
        {
          ...teachingRange(selection),
          stage: book.stage,
          subject: book.subject,
          grade: book.grade || book.stage + "通用",
          edition: book.edition,
          volume: book.volume,
          chapter: "",
          syllabus: "",
          knowledgePoints: [],
          title: book.title,
          type: book.kind === "学生用书" ? "textbook" : "reference",
          source: book.publisher,
          sourceUrl: book.sourceUrl,
          region: book.region,
          attachmentIds: [attachment.id],
          answerIds: [],
          questionIds: [],
        },
        book.key,
      );
      onSaved();
    }
    onRead({ row });
  }
  function tile(book: BookEntry) {
    return (
      <BookTile
        key={book.key}
        book={book}
        installed={!!local(book)}
        busy={op.busy && pending === book.key}
        disabled={op.busy && pending !== book.key}
        error={pending === book.key ? op.error : undefined}
        onRead={() => void op.run(() => read(book))}
      />
    );
  }
  return (
    <div className="textbook-shelf">
      <Panel padded title="教材目录">
        <div className="book-search">
          <Field label="查找教材">
            <input
              placeholder="书名、出版社或学科"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(0);
              }}
            />
          </Field>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={all}
              onChange={(e) => {
                setAll(e.target.checked);
                setGrade("");
                setEdition("");
                setPage(0);
              }}
            />
            跨学段学科查找
          </label>
        </div>
        <details className="book-filters">
          <summary>筛选教材</summary>
          <div className="form-grid">
            <Field label="教材地区">
              <select value={region} onChange={event => changeRegion(event.target.value)}>
                <option>内地</option>
                <option>香港</option>
              </select>
            </Field>
            <Field label="书架年级">
              <select
                value={grade}
                onChange={(e) => {
                  setGrade(e.target.value);
                  setPage(0);
                }}
              >
                <option value="">全部年级</option>
                {[...new Set(scoped.map((r) => r.grade).filter(Boolean))].map(
                  (g) => (
                    <option key={g}>{g}</option>
                  ),
                )}
              </select>
            </Field>
            <Field label="书架版本">
              <select
                value={edition}
                onChange={(e) => {
                  setEdition(e.target.value);
                  setPage(0);
                }}
              >
                <option value="">全部版本</option>
                {[...new Set(scoped.map((r) => r.edition))].map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
            </Field>
            <Field label="阅读方式">
              <select
                value={access}
                onChange={(e) => {
                  setAccess(e.target.value);
                  setPage(0);
                }}
              >
                <option value="">全部方式</option>
                <option value="本机 PDF">可下载 PDF</option>
                <option value="出版社在线">出版社在线阅读</option>
              </select>
            </Field>
          </div>
        </details>
        {owned.length > 0 && (
          <section aria-label="本机教材">
            <h3 className="shelf-subhead">本机教材</h3>
            <div className="books-owned">
              {owned.map((row) => (
                <div key={row.id}>
                  <div>
                    <strong>{row.data.value.title}</strong>
                    <p>{row.data.value.source} · 离线可读</p>
                  </div>
                  <Button small onClick={() => onRead({ row })}>
                    阅读本机教材
                  </Button>
                </div>
              ))}
            </div>
          </section>
        )}
        <p className="book-count">
          {[all ? "全部学段学科" : selection.stage + " · " + selection.subject, region !== "内地" && region, filtered.length + " 册"].filter(Boolean).join(" · ")}
        </p>
        {filtered.length ? (
          <>
            <div className="book-grid">
              {filtered
                .slice(current * pageSize, current * pageSize + pageSize)
                .map(tile)}
            </div>
            <Pagination
              label="教材书架分页"
              page={page}
              unit="册"
              total={filtered.length}
              pageSize={pageSize}
              onChange={setPage}
            />
          </>
        ) : (
          <p>当前条件下没有收录的教材。可调整筛选或跨学段学科查找。</p>
        )}
      </Panel>
      {region === "内地" && (
        <Panel padded title="国家中小学智慧教育平台">
          <p>
            平台提供多版本教材目录，阅读正文需使用国家智慧教育平台账号登录。
          </p>
          <div className="button-group">
            <Button
              small
              icon={BookOpen}
              onClick={() =>
                void platform.run(async () => {
                  const open = bridge().openPublisherBook;
                  if (!open) throw Error("未连接出版社阅读器。");
                  await open("https://basic.smartedu.cn/tchMaterial");
                })
              }
            >
              在工作台打开平台
            </Button>
            <Button
              small
              tone="ghost"
              icon={ExternalLink}
              onClick={() =>
                void platform.run(() =>
                  bridge().openExternal(
                    "https://basic.smartedu.cn/tchMaterial",
                  ),
                )
              }
            >
              在浏览器打开
            </Button>
          </div>
          <InlineError error={platform.error} />
        </Panel>
      )}
      <details className="book-filters">
        <summary>
          {selection.stage} {selection.subject}课程标准
        </summary>
        <div className="book-grid">{selectedStandards.map(tile)}</div>
        <Button
          small
          tone="ghost"
          icon={ExternalLink}
          onClick={() =>
            void platform.run(() =>
              bridge().openExternal(
                selection.stage === "高中"
                  ? "https://www.moe.gov.cn/srcsite/A26/s8001/202006/t20200603_462199.html"
                  : "https://www.moe.gov.cn/srcsite/A26/s8001/202204/t20220420_619921.html",
              ),
            )
          }
        >
          教育部发布页
        </Button>
        <InlineError error={platform.error} />
      </details>
    </div>
  );
}
