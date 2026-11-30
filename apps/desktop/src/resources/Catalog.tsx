import type { TaxonomyTopic } from "@classmemo/shared";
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
import { paperSources, type PaperSource } from "./paper-sources";
import {
  storeResource,
  teachingRange,
  type Extension,
  type LibraryResource,
  type ResourceSelection,
} from "./model";
import { practicePacks, practiceSheet } from "./practice";
import { installPractice, installedPracticeVersion } from "./practice-install";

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
  onBooks,
  onTopic,
}: {
  selection: ResourceSelection;
  library: Extension<LibraryResource>[];
  onSaved: () => void;
  onBooks: () => void;
  onTopic: (topic: TaxonomyTopic) => void;
}) {
  const [year, setYear] = useState(0);
  const [selectedRegion, setRegion] = useState("");
  const [page, setPage] = useState(0);
  const [allPacks, setAllPacks] = useState(false);
  const op = useOperation();
  const { subject, stage } = selection;
  const regionOptions = stage === "初中" ? [...new Set([
    ...paperSources.filter(p => p.stage === stage && p.subjects.includes(subject)).map(p => p.region),
    ...outside.filter(p => p.stage === stage && p.subject.includes(subject)).map(p => p.region),
  ])] : regions;
  const region = regionOptions.includes(selectedRegion) ? selectedRegion : "";
  const papers =
    stage === "初中"
      ? paperSources.filter(
          (p) =>
            p.stage === "初中" &&
            (!region || p.region === region) &&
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
  const change = async (action: () => Promise<unknown>, message = "已加入本地资料库") => {
    if (await op.run(action, message)) onSaved();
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
        onTopic={onTopic}
      />
      <div className="book-entry">
        <span>教材与课程标准</span>
        <Button small onClick={onBooks}>打开教材书架</Button>
      </div>
      <Panel
        padded
        title="原创练习包"
        className="mt"
        action={
          <Button small onClick={() => setAllPacks(!allPacks)}>
            {allPacks ? "仅看本学科" : "全部练习包"}
          </Button>
        }
      >
        {!packs.length && (
          <p>本学科尚无内置原创包。可选择其他学科，或导入自有练习。</p>
        )}
        {packs.map((pack) => {
          const installed = installedPracticeVersion(library.find(row => row.data.key === pack.id));
          const current = installed >= pack.version;
          return (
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
                  disabled={current || op.busy}
                  onClick={() => void change(() => installPractice(pack), installed ? "已补充本地练习包" : "已加入本地资料库")}
                >
                  {current ? "已入库" : installed ? "更新本地练习包" : "安装到本机"}
                </Button>
              </div>
            </div>
          );
        })}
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
                {regionOptions.map((r) => (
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
