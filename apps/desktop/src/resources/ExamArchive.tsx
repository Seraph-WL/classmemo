import { useEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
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
import { clampPage } from "../components/Pagination";
import { paperSources, type PaperSource } from "./paper-sources";
import type { ResourceSelection } from "./model";
import { nationalEntries, type IndexEntry } from "./national-exams";
import datasets from "../../../../packages/shared/src/exam-datasets.json";
// Links from peiyu-edu/peiyu-edu.github.io at 7b147e8779478feb02c83ff083fdf9e1dbeb4084.
// The publisher hosts the questions and solutions.
import juniorCommunity from "./junior-community-exams.json";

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
  ...juniorCommunity.map(item => ({
    community: true,
    year: item.year,
    region: item.region,
    stage: "初中",
    subject: ["数学"],
    label: item.label,
    publisher: ["培玉初中数学", item.count && `${item.count} 题`, item.note].filter(Boolean).join(" · "),
    url: `https://peiyu-edu.github.io/junior/exam-bank/index.html?${item.paper ? "mock=" + item.paper : "q=" + item.question}`,
    status: item.paper ? "社区整卷转录" : "社区单题转录",
  })),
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
export type ExamDataset = (typeof datasets)[number];
type ArchiveRow =
  | { kind: "paper"; item: PaperSource }
  | { kind: "article"; item: (typeof outside)[number] }
  | { kind: "index"; item: IndexEntry }
  | { kind: "dataset"; item: ExamDataset };

const pageSize = 8;
function normalize(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(
      /(新高考|全国)(一|二|三|iii|ii|i)(?=卷|$)/g,
      (_, name: string, numeral: string) =>
        name +
        (
          { 一: 1, 二: 2, 三: 3, i: 1, ii: 2, iii: 3 } as Record<string, number>
        )[numeral],
    );
}
type OpenPaper = (paper: PaperSource, stillSelected: () => boolean) => Promise<void>;

function PaperRow({ paper, local, onRead }: { paper: PaperSource; local: boolean; onRead: OpenPaper }) {
  const op = useOperation();
  const visible = useRef(false);
  const [percent, setPercent] = useState<number>();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!op.busy) return;
    const timeout = setTimeout(() => setSlow(true), 5000);
    return () => clearTimeout(timeout);
  }, [op.busy]);
  useEffect(() => {
    visible.current = true;
    return () => { visible.current = false; };
  }, []);
  const read = () => op.run(async () => {
    setPercent(undefined);
    setSlow(false);
    const unsubscribe = bridge().subscribe?.(event => {
      if (visible.current && event.type === "resource.download" && event.source === paper.id && typeof event.percent === "number")
        setPercent(event.percent);
    });
    try {
      await onRead(paper, () => visible.current);
    } finally {
      unsubscribe?.();
    }
  });
  return <div className="resource-row">
    <div>
      <Badge>{paper.format}</Badge>
      <h3>{paper.title}</h3>
      <p>{paper.publisher} · PDF · {paper.bytes < 1048576
        ? Math.ceil(paper.bytes / 1024) + " KiB" : (paper.bytes / 1048576).toFixed(1) + " MiB"}</p>
      {op.busy && slow && (!local || percent !== undefined) && <p role="status">可以继续备课，下载完成后可在「本地资料」打开。</p>}
      <InlineError error={op.error} retry={read} />
    </div>
    <div className="button-group">
      <ExternalButton url={paper.sourceUrl}>来源</ExternalButton>
      <Button small busy={op.busy} onClick={() => void read()}>
        {op.busy ? (percent !== undefined ? "下载中 " + percent + "%" : local ? "正在打开…" : "正在获取试卷…")
          : local ? "打开本机试卷" : "下载并阅读"}
      </Button>
    </div>
  </div>;
}
export function ExamArchive({
  selection,
  hasLocal,
  onRead,
  onDataset,
  onPractice,
}: {
  selection: ResourceSelection;
  hasLocal: (id: string) => boolean;
  onRead: OpenPaper;
  onDataset: (item: ExamDataset, year: string) => Promise<void>;
  onPractice?: () => void;
}) {
  const { stage, subject } = selection;
  const [year, setYear] = useState(0),
    [region, setRegion] = useState("");
  const [source, setSource] = useState(""),
    [query, setQuery] = useState(""),
    [page, setPage] = useState(0);
  const op = useOperation();
  const papers = paperSources.filter(
    (p) => p.stage === stage && p.subjects.includes(subject),
  );
  const articles = outside.filter(
    (a) => a.stage === stage && a.subject.includes(subject),
  );
  const entries = stage === "高中" ? matchingEntries(subject, "", 0) : [];
  const sets =
    stage === "高中" ? datasets.filter((d) => d.subject === subject) : [];
  const regionOptions =
    stage === "高中"
      ? regions
      : regions.filter(region => papers.some(p => p.region === region) || articles.some(a => a.region === region));
  const years = [
    ...new Set(
      [...papers, ...articles, ...entries]
        .map((p) => p.year)
        .concat(sets.flatMap((d) => Object.keys(d.years).map(Number))),
    ),
  ].sort((a, b) => b - a);
  const rows: ArchiveRow[] = [];
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  function include(text: string) {
    return terms.every((term) => normalize(text).includes(term));
  }
  function inScope(y: number, location: string) {
    return (!year || y === year) && (!region || location.includes(region));
  }
  if (source !== "external" && source !== "community") {
    for (const item of [...papers].sort((a, b) => b.year - a.year)) {
      if (
        inScope(item.year, item.region) &&
        include(
          [item.title, item.region, item.publisher, subject, item.format].join(
            " ",
          ),
        )
      )
        rows.push({ kind: "paper", item });
    }
    if (!region)
      for (const item of sets) {
        const years = Object.keys(item.years);
        if (
          (!year || years.includes(String(year))) &&
          include(
            [subject, item.title, ...years, "高考 真题转录 OpenLMLab"].join(
              " ",
            ),
          )
        )
          rows.push({ kind: "dataset", item });
      }
  }
  if (source !== "local") {
    for (const item of [...articles].sort((a, b) => b.year - a.year))
      if (
        (source !== "community" || ("community" in item && item.community)) &&
        inScope(item.year, item.region) &&
        include(
          [item.year, item.label, item.region, item.publisher, item.status, subject].join(
            " ",
          ),
        )
      )
        rows.push({ kind: "article", item });
    for (const item of entries.slice().sort((a, b) => b.year - a.year))
      if (
        (source !== "community" || item.community) &&
        inScope(item.year, item.regions + " " + item.paper) &&
        include(
          [item.year, item.paper, item.regions, item.subject, subject,
            item.community?.publisher, item.community?.coverage,
            item.community?.format, item.community && "社区"].join(" "),
        )
      )
        rows.push({ kind: "index", item });
  }
  const start = clampPage(page, rows.length, pageSize) * pageSize;
  function reset() {
    setYear(0);
    setRegion("");
    setSource("");
    setQuery("");
    setPage(0);
  }
  return (
    <Panel
      padded
      title={stage === "高中" ? "历年高考目录" : "历年中考目录"}
      className="exam-archive"
      action={
        onPractice && (
          <Button small onClick={onPractice}>
            按本学科知识点找练习
          </Button>
        )
      }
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
            <option value={0}>全部年份</option>
            {years.map((y) => (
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
        <Field label="阅读方式">
          <select
            value={source}
            onChange={(e) => {
              setSource(e.target.value);
              setPage(0);
            }}
          >
            <option value="">全部来源</option>
            <option value="local">应用内阅读</option>
            <option value="external">外部来源</option>
            {(entries.some(e => e.community) || articles.some(a => "community" in a && a.community)) &&
              <option value="community">社区真题</option>}
          </select>
        </Field>
        <Field label="查找试卷">
          <input
            type="search"
            value={query}
            placeholder="卷名、年份、地区或来源"
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
          />
        </Field>
      </div>
      {!rows.length && (
        <div className="resource-summary">
          <p>当前条件下没有收录的试卷。</p>
          {year || region || source || query ? (
            <Button small onClick={reset}>
              清除筛选
            </Button>
          ) : null}
        </div>
      )}
      {rows.slice(start, start + pageSize).map((row) => {
        if (row.kind === "paper") {
          return <PaperRow key={row.item.id} paper={row.item} local={hasLocal(row.item.id)} onRead={onRead} />;
        }
        if (row.kind === "dataset") {
          const d = row.item,
            dates = Object.keys(d.years),
            dateLabel =
              year || [...new Set([dates[0], dates.at(-1)])].join("–");
          const counts: Partial<Record<string, number>> = d.years;
          return (
            <div className="resource-row" key={d.id}>
              <div>
                <Badge>真题研究转录</Badge>
                <h3>
                  {dateLabel} 高考{d.subject} · {d.title}
                </h3>
                <p>
                  OpenLMLab · {year ? counts[year] : d.indices.length} 题或题组
                </p>
              </div>
              <Button
                small
                disabled={op.busy}
                onClick={() =>
                  void op.run(() => onDataset(d, year ? String(year) : ""))
                }
              >
                阅读题目
              </Button>
            </div>
          );
        }
        if (row.kind === "article") {
          const a = row.item;
          return (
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
          );
        }
        const e = row.item;
        const otherLinks = [...new Set(Object.values(e.links))].map((url) => (
          <ExternalButton key={url} url={url}>
            {Object.keys(e.links).filter((label) => e.links[label] === url).join(" / ")}
          </ExternalButton>
        ));
        return (
          <div
            className="resource-row"
            key={e.year + e.paper + e.subject + e.regions}
          >
            <div>
              <Badge>{e.community?.coverage ?? "网站索引"}</Badge>
              <h3>
                {e.paper.includes(String(e.year))
                  ? e.paper
                  : e.year + " " + e.paper + " · " + e.subject}
              </h3>
              <p>{e.regions || e.paper}</p>
              {e.community && <p>
                {e.community.publisher} · {e.community.format}
                {e.community.pages && " · " + e.community.pages + " 页"}
              </p>}
              {e.community && (
                <details className="exam-source-note">
                  <summary>来源说明</summary>
                  <p>{e.community.rights}</p>
                  {otherLinks.length > 0 && <div className="button-group">{otherLinks}</div>}
                </details>
              )}
            </div>
            <div className="button-group">
              {e.community && <ExternalButton url={e.community.url}>
                {e.community.format === "PDF" ? "在来源页看试卷" : "在来源页获取 " + e.community.format}
              </ExternalButton>}
              {!e.community && otherLinks}
            </div>
          </div>
        );
      })}
      <Pagination
        page={page}
        total={rows.length}
        pageSize={pageSize}
        label="历年试卷分页"
        onChange={setPage}
      />
      {op.busy && <p role="status">正在读取试题…</p>}
      <InlineError error={op.error} />
    </Panel>
  );
}
