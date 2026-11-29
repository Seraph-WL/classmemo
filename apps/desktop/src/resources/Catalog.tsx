import type { LocalReader } from "./Library";
import { QuestionStudio } from "./QuestionStudio";
import { useState } from "react";
import { Download, ExternalLink } from "lucide-react";
import { bridge } from "../api";
import { useOperation } from "../hooks";
import {
  Badge,
  Button,
  Field,
  InlineError,
  Pagination,
  Panel,
} from "../components/ui";
import examIndex from "./exam-index.json";
import textbooks from "./textbooks.json";
import curriculumFiles from "../../../../packages/shared/src/curriculum-downloads.json";
import { paperSources, type PaperSource } from "./paper-sources";
import {
  installPractice,
  storeResource,
  teachingRange,
  type Extension,
  type LibraryResource,
  type ResourceSelection,
} from "./model";
import { practicePacks, practiceSheet } from "./practice";

export type IndexEntry = {
  year: number;
  paper: string;
  regions: string;
  subject: string;
  links: Record<string, string>;
};
export const nationalEntries = examIndex.map((row) => ({
  ...row,
  links: Object.fromEntries(
    Object.entries(row.links).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  ),
}));
export const regions =
  "北京 天津 河北 山西 内蒙古 辽宁 吉林 黑龙江 上海 江苏 浙江 安徽 福建 江西 山东 河南 湖北 湖南 广东 广西 海南 重庆 四川 贵州 云南 西藏 陕西 甘肃 青海 宁夏 新疆".split(
    " ",
  );
export function matchingEntries(subject: string, region: string, year: number) {
  return nationalEntries.filter(
    (row) =>
      (!year || row.year === year) &&
      (!region || row.regions.includes(region) || row.paper.includes(region)) &&
      (row.subject.includes(subject) ||
        (subject === "思想政治" && /政治|文综|综合（文）/.test(row.subject)) ||
        (["历史", "地理"].includes(subject) &&
          /文综|综合（文）/.test(row.subject)) ||
        (["物理", "化学", "生物"].includes(subject) &&
          /理综|综合（理）/.test(row.subject))),
  );
}
export function ExternalButton({
  url,
  children,
}: {
  url: string;
  children: React.ReactNode;
}) {
  const op = useOperation();
  return (
    <>
      <Button
        icon={ExternalLink}
        small
        onClick={() => void op.run(() => bridge().openExternal(url))}
      >
        {children}
      </Button>
      <InlineError error={op.error} />
    </>
  );
}
const outside = [
  {
    year: 2025,
    region: "江西",
    stage: "初中",
    subject: ["语文", "数学", "英语", "物理", "化学", "道德与法治", "历史"],
    label: "江西省初中学业水平考试 · 分科试卷及答案",
    publisher: "景德镇市人民政府",
    url: "https://jdz.gov.cn/zwzx/ztbd/ggqsydw/gzdt/t1031780.shtml",
    status: "官方原卷",
  },
  {
    year: 2024,
    region: "江苏",
    stage: "初中",
    subject: ["语文", "数学", "英语", "物理", "化学", "道德与法治", "历史"],
    label: "苏州市中考试题及参考答案",
    publisher: "苏州市教育局",
    url: "https://jyj.suzhou.gov.cn/szjyj/jyyw/202406/74442c380ce2468eb76107f1a2aa047a.shtml",
    status: "官方原卷",
  },
  {
    year: 2025,
    region: "浙江",
    stage: "高中",
    subject: [
      "英语",
      "思想政治",
      "历史",
      "地理",
      "物理",
      "化学",
      "生物",
      "通用技术",
      "信息技术",
    ],
    label: "浙江省 1 月选考和英语科目试题评析",
    publisher: "浙江省教育考试院",
    url: "https://www.zjzs.net/art/2025/1/10/art_31_10738.html",
    status: "命题评析",
  },
  {
    year: 2026,
    region: "浙江",
    stage: "高中",
    subject: [
      "英语",
      "思想政治",
      "历史",
      "地理",
      "物理",
      "化学",
      "生物",
      "通用技术",
      "信息技术",
    ],
    label: "浙江省 1 月选考和英语科目试题评析",
    publisher: "浙江省教育考试院",
    url: "https://www.zjzs.net/art/2026/1/9/art_31_11861.html",
    status: "命题评析",
  },
];
export function ResourceCatalog({
  selection,
  library,
  onSaved,
  onRead,
}: {
  selection: ResourceSelection;
  library: Extension<LibraryResource>[];
  onSaved: () => void;
  onRead: (view: LocalReader) => void;
}) {
  const [year, setYear] = useState(0);
  const [region, setRegion] = useState("");
  const [page, setPage] = useState(0);
  const [allPacks, setAllPacks] = useState(false);
  const op = useOperation();
  const { subject, stage } = selection;
  const papers =
    stage === "初中"
      ? paperSources.filter(
          (p) =>
            p.stage === "初中" &&
            (!region || region === "福建") &&
            (!year || p.year === year) &&
            p.subjects.includes(subject),
        )
      : [];
  const articles = outside.filter(
    (r) =>
      r.stage === stage &&
      r.subject.includes(subject) &&
      (!region || r.region === region) &&
      (!year || r.year === year),
  );
  const entries =
    stage === "高中"
      ? matchingEntries(subject, region, year).sort((a, b) => b.year - a.year)
      : [];
  const packs = practicePacks.filter(
    (p) => allPacks || (p.range.stage === stage && p.range.subject === subject),
  );
  const has = (key: string) => library.some((r) => r.data.key === key);
  const change = async (action: () => Promise<unknown>) => {
    if (await op.run(action, "已加入本地资料库")) onSaved();
  };
  const download = async (paper: PaperSource) => {
    const fetch = bridge().downloadOfficialPaper;
    if (!fetch) throw new Error("当前工作台未连接原件下载服务。");
    const file = await fetch(paper.id);
    return storeResource(
      {
        ...teachingRange(selection),
        stage: paper.stage,
        grade: paper.grade,
        edition: paper.edition,
        volume: paper.volume,
        chapter: "",
        knowledgePoints: [],
        syllabus: paper.subjects.join("、"),
        title: paper.title,
        type: "exam",
        source: paper.publisher,
        sourceUrl: paper.sourceUrl,
        year: paper.year,
        region: paper.region,
        attachmentIds: [file.id],
        answerIds: [],
        questionIds: [],
      },
      paper.id,
    );
  };
  const references = curriculumFiles.filter(
    (file) =>
      file.subjects.includes(subject) &&
      file.stages.includes(stage) &&
      (!file.grade || file.grade === selection.grade),
  );
  const downloadReference = async (file: (typeof curriculumFiles)[number]) => {
    const fetch = bridge().downloadOfficialPaper;
    if (!fetch) throw new Error("当前工作台未连接原件下载服务。");
    const copy = await fetch(file.id);
    return storeResource(
      {
        ...teachingRange(selection),
        grade: file.grade || "学段通用",
        edition: file.publisher,
        volume: file.kind,
        chapter: "",
        syllabus: "",
        knowledgePoints: [],
        title: file.title,
        type: file.kind === "学生用书" ? "textbook" : "reference",
        source: file.publisher,
        sourceUrl: file.sourceUrl,
        attachmentIds: [copy.id],
        answerIds: [],
        questionIds: [],
      },
      file.id + "-" + stage,
    );
  };
  const matchedBooks = textbooks.filter(
    (book) =>
      book.stage === stage &&
      book.subject === subject &&
      (!book.grade || book.grade === selection.grade) &&
      (!book.volume || book.volume === selection.volume) &&
      (!/A版|B版/.test(selection.edition) ||
        book.title.includes(selection.edition.includes("A版") ? "A版" : "B版")),
  );
  const pepEdition = /人教|统编/.test(selection.edition);
  const pepSubject = subject === "生物" ? "生物学" : subject;
  const pageNumber = Math.min(
    page,
    Math.max(0, Math.ceil(entries.length / 8) - 1),
  );
  return (
    <>
      <QuestionStudio
        selection={selection}
        library={library}
        download={download}
        onSaved={onSaved}
      />
      <Panel padded title="教材与课程标准" className="mt">
        {library
          .filter(
            (row) =>
              row.data.value.type === "textbook" &&
              row.data.value.subject === subject &&
              row.data.value.stage === stage &&
              row.data.value.attachmentIds.length,
          )
          .map((row) => (
            <div className="resource-row" key={row.id}>
              <div>
                <Badge>本机教材 · 离线</Badge>
                <h3>{row.data.value.title}</h3>
              </div>
              <Button small onClick={() => onRead({ row })}>
                阅读本机教材
              </Button>
            </div>
          ))}
        {pepEdition &&
          matchedBooks.map((book) => (
            <div className="resource-row" key={book.url}>
              <div>
                <Badge>出版方电子教材</Badge>
                <h3>{book.title}</h3>
                <p>人民教育出版社 · 在线原版，访问以出版社开放状态为准</p>
              </div>
              <div className="button-group">
                <Button
                  small
                  onClick={() =>
                    void op.run(async () => {
                      const open = bridge().openPublisherBook;
                      if (!open) throw Error("此版本未连接教材阅读器。");
                      await open(book.url);
                    })
                  }
                >
                  工作台内阅读
                </Button>
                <ExternalButton url={book.url}>浏览器阅读</ExternalButton>
              </div>
            </div>
          ))}
        {references.map((file) => (
          <div className="resource-row" key={file.id}>
            <div>
              <Badge>{file.kind}</Badge>
              <h3>{file.title}</h3>
              <p>
                {file.publisher} · PDF · {(file.bytes / 1048576).toFixed(1)} MiB
              </p>
            </div>
            <div className="button-group">
              <ExternalButton url={file.sourceUrl}>来源</ExternalButton>
              <Button
                small
                icon={Download}
                disabled={op.busy}
                onClick={() =>
                  void op.run(async () => {
                    let local = library.find(
                      (row) => row.data.key === file.id + "-" + stage,
                    );
                    if (!local) {
                      local = await downloadReference(file);
                      onSaved();
                    }
                    onRead({ row: local });
                  })
                }
              >
                {has(file.id + "-" + stage) ? "阅读本机原件" : "下载并阅读"}
              </Button>
            </div>
          </div>
        ))}
        <div className="button-group">
          <ExternalButton
            url={
              "https://jc.pep.com.cn/?" +
              new URLSearchParams({ filed: stage, subject: pepSubject })
            }
          >
            人教社 · {stage}
            {subject}电子教材
          </ExternalButton>
          <Button
            small
            onClick={() =>
              void op.run(async () => {
                const open = bridge().openPublisherBook;
                if (!open) throw Error("此版本未连接教材阅读器。");
                await open("https://basic.smartedu.cn/tchMaterial");
              })
            }
          >
            多版本教材 · 工作台阅读
          </Button>
          <ExternalButton url="https://basic.smartedu.cn/tchMaterial">
            多版本教材 · 浏览器入口
          </ExternalButton>
          <ExternalButton
            url={
              stage === "高中"
                ? "https://www.moe.gov.cn/srcsite/A26/s8001/202006/t20200603_462199.html"
                : "https://www.moe.gov.cn/srcsite/A26/s8001/202204/t20220420_619921.html"
            }
          >
            教育部 · {stage === "高中" ? "普通高中" : "义务教育"}课程标准
          </ExternalButton>
        </div>
        <p className="field-hint mt-sm">
          在发布方阅读对应版本。已有获准使用的教材
          PDF，可在「本地资料」按册导入。
        </p>
      </Panel>
      <Panel
        padded
        title="原创练习包"
        className="mt"
        action={
          <Button small onClick={() => setAllPacks(!allPacks)}>
            {allPacks ? "仅看本科" : "全部练习包"}
          </Button>
        }
      >
        {!packs.length && (
          <p>本学科尚无内置原创包。可选择其他学科，或导入自有练习。</p>
        )}
        {packs.map((pack) => (
          <div className="resource-row" key={pack.id}>
            <div>
              <strong>{pack.title}</strong>
              <p>
                {pack.range.grade} · {pack.range.subject} ·{" "}
                {pack.questions.length} 道原创题及解析
              </p>
            </div>
            <div className="button-group">
              <Button
                small
                onClick={() =>
                  void op.run(() =>
                    bridge().printDocument({
                      html: practiceSheet(pack),
                      format: "pdf",
                      title: pack.title + " · 练习与答案",
                    }),
                  )
                }
              >
                导出练习 PDF
              </Button>
              <Button
                small
                icon={Download}
                disabled={has(pack.id) || op.busy}
                onClick={() => void change(() => installPractice(pack))}
              >
                {has(pack.id) ? "已入库" : "安装到本机"}
              </Button>
            </div>
          </div>
        ))}
      </Panel>
      {stage !== "小学" && (
        <Panel
          padded
          title={stage === "高中" ? "历年高考目录" : "历年中考目录"}
          className="mt"
        >
          <div className="form-grid">
            <Field label="考试年份">
              <select
                value={year}
                onChange={(e) => {
                  setYear(Number(e.target.value));
                  setPage(0);
                }}
              >
                <option value={0}>2022–2026 全部年份</option>
                {[2026, 2025, 2024, 2023, 2022].map((y) => (
                  <option key={y}>{y}</option>
                ))}
              </select>
            </Field>
            <Field label="考试地区">
              <select
                value={region}
                onChange={(e) => {
                  setRegion(e.target.value);
                  setPage(0);
                }}
              >
                <option value="">全国各地区</option>
                {regions.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </Field>
          </div>
          {papers.map((p) => (
            <div className="resource-row" key={p.id}>
              <div>
                <Badge>官方原卷及答案</Badge>
                <h3>{p.title}</h3>
                <p>福州市教育局 · PDF · {(p.bytes / 1048576).toFixed(0)} MiB</p>
              </div>
              <div className="button-group">
                <ExternalButton url={p.sourceUrl}>来源</ExternalButton>
                <Button
                  small
                  disabled={op.busy || has(p.id)}
                  icon={Download}
                  onClick={() => void change(() => download(p))}
                >
                  {has(p.id) ? "已入库" : "下载原件"}
                </Button>
              </div>
            </div>
          ))}
          {articles.map((a) => (
            <div className="resource-row" key={a.url}>
              <div>
                <Badge>{a.status}</Badge>
                <h3>
                  {a.year} {a.label}
                </h3>
                <p>{a.publisher}</p>
              </div>
              <ExternalButton url={a.url}>在发布方阅读</ExternalButton>
            </div>
          ))}
          {entries.slice(pageNumber * 8, pageNumber * 8 + 8).map((e, i) => (
            <div className="resource-row" key={i}>
              <div>
                <Badge>出版网站索引</Badge>
                <h3>
                  {e.year === 2026
                    ? e.paper
                    : e.year + " " + e.paper + " · " + e.subject}
                </h3>
                <p>
                  {e.year === 2026 ? "考试卷网" : "教育在线"} ·{" "}
                  {e.regions || e.paper}
                </p>
              </div>
              <div className="button-group">
                {[...new Set(Object.values(e.links))].map((url) => (
                  <ExternalButton key={url} url={url}>
                    {Object.keys(e.links)
                      .filter((k) => e.links[k] === url)
                      .join(" / ")}
                  </ExternalButton>
                ))}
              </div>
            </div>
          ))}
          <Pagination
            page={pageNumber}
            total={entries.length}
            pageSize={8}
            onChange={setPage}
          />
          {!entries.length && !papers.length && !articles.length && (
            <p>
              尚未收录此年份、地区及学科的来源，可在本地资料中导入整卷与答案。
            </p>
          )}
        </Panel>
      )}
      <InlineError error={op.error} />
      {op.busy && (
        <div aria-live="polite" className="info-box mt-sm">
          正在准备本地资料，请稍候…
        </div>
      )}
    </>
  );
}
