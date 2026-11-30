import { useState } from "react";
import { taxonomySubjects, type TaxonomySubject, type TaxonomyTopic } from "@classmemo/shared";
import { TaxonomyExplorer } from "./TaxonomyExplorer";
import { bridge } from "../api";
import { useOperation } from "../hooks";
import {
  Badge,
  Button,
  Field,
  InlineError,
  Panel,
  Pagination,
} from "../components/ui";
import { QuestionCard } from "../pages/Questions";
import type { Extension, LibraryResource, ResourceSelection } from "./model";
import { practicePacks } from "./practice";
import { examRows, practiceRows, putPicks, type PickedQuestion } from "./shelf";
import datasets from "../../../../packages/shared/src/exam-datasets.json";
import {
  paperSources as papers,
  paperSections as sections,
} from "./paper-sources";
import { OfficialReader } from "./OfficialReader";

export function QuestionStudio({
  selection,
  library,
  download,
  onSaved,
  onTopic,
}: {
  selection: ResourceSelection;
  library: Extension<LibraryResource>[];
  download: (
    item: (typeof papers)[number],
  ) => Promise<Extension<LibraryResource>>;
  onSaved: () => void;
  onTopic: (topic: TaxonomyTopic) => void;
}) {
  const [all, setAll] = useState(false),
    [selected, setSelected] = useState(""),
    [year, setYear] = useState(""),
    [query, setQuery] = useState("");
  const [sets, setSets] = useState<Record<string, PickedQuestion[]>>({});
  const [basket, setBasket] = useState<PickedQuestion[]>([]),
    [title, setTitle] = useState(""),
    [page, setPage] = useState(0);
  const [pdf, setPdf] = useState<{
    id: string;
    section: (typeof sections)[number];
  }>();
  const op = useOperation();
  const { subject, stage } = selection;
  const range = (s: string, st: string) =>
    all || (subject === s && stage === st);
  const packs = practicePacks.filter((p) =>
    range(p.range.subject, p.range.stage),
  );
  const datasetList = datasets
    .filter((p) => range(p.subject, "高中"))
    .sort((a, b) =>
      Object.keys(b.years).at(-1)!.localeCompare(Object.keys(a.years).at(-1)!),
    );
  const subjectKeys = Object.keys(taxonomySubjects) as TaxonomySubject[];
  const graphSubjects = subjectKeys.filter(key => all || taxonomySubjects[key] === subject);
  const options = [
    ...packs.map((p) => ({
      id: p.id,
      label:
        p.range.grade +
        " · " +
        p.range.subject +
        " · " +
        p.title +
        "（" +
        p.questions.length +
        " 题）",
    })),
    ...datasetList.map((p) => ({
      id: p.id,
      label:
        "高考 · " +
        p.subject +
        " · " +
        p.title +
        " · " +
        p.id.split("_")[0].slice(3) +
        "（" +
        p.indices.length +
        " 题／题组）",
    })),
    ...graphSubjects.map(key => ({ id: "taxonomy-" + key, label: taxonomySubjects[key] + " · 知识点与诊断练习" })),
  ];
  const id = options.some((p) => p.id === selected) ? selected : options[0]?.id;
  const pack = packs.find((p) => p.id === id),
    dataset = datasetList.find((p) => p.id === id);
  const graph = graphSubjects.find(key => id === "taxonomy-" + key);
  const suggestedGraph = graphSubjects.find(key => taxonomySubjects[key] === subject) || graphSubjects[0];
  const suggestedDataset = stage === "高中" && !dataset ? datasetList[0] : undefined;
  const rows = pack ? practiceRows(pack) : sets[id] || [];
  const selectedYear = dataset && Object.hasOwn(dataset.years, year) ? year : "";
  const results = rows.filter(
    (r) =>
      (!selectedYear || String(r.year) === selectedYear) &&
      (!query.trim() ||
        (r.data.stem + " " + r.data.source)
          .toLowerCase()
          .includes(query.trim().toLowerCase())),
  );
  const current = Math.min(
    page,
    Math.max(0, Math.ceil(results.length / 3) - 1),
  );
  const setSource = (value: string) => {
    setSelected(value);
    setPage(0);
    setYear("");
    setQuery("");
  };
  const choose = (row: PickedQuestion) =>
    setBasket((prev) =>
      prev.some((item) => item.key === row.key)
        ? prev.filter((item) => item.key !== row.key)
        : prev.length < 100
          ? [...prev, row]
          : prev,
    );
  const save = async (asPaper: boolean) => {
    if (
      await op.run(
        () =>
          putPicks(
            basket,
            asPaper ? title.trim() || subject + "选题练习" : undefined,
          ),
        asPaper ? "试卷已保存到组卷，所选题已入库" : "所选题已加入题库",
      )
    ) {
      setBasket([]);
      onSaved();
    }
  };
  const official = sections
    .filter(
      (s) =>
        s.subject === subject &&
        papers.find((p) => p.id === s.source)?.stage === stage,
    )
    .slice()
    .sort((a, b) => b.source.localeCompare(a.source));
  async function readSet(item: (typeof datasets)[number]) {
    if (id !== item.id) setSource(item.id);
    if (sets[item.id]) return;
    const read = bridge().readExamDataset;
    if (!read) throw Error("当前版本未连接题集读取服务。");
    const loaded = examRows(item, await read(item.id));
    setSets((previous) => ({ ...previous, [item.id]: loaded }));
  }
  async function openOfficial(
    item: (typeof papers)[number],
    section: (typeof sections)[number],
  ) {
    let local = library.find((r) => r.data.key === item.id);
    if (!local) {
      local = await download(item);
      onSaved();
    }
    setPdf({ id: local.data.value.attachmentIds[0], section });
  }
  return (
    <Panel padded title="选题与组卷">
      <div className="form-grid">
        <Field label="题集">
          <select value={id || ""} onChange={(e) => setSource(e.target.value)}>
            {!options.length && <option value="">该科目暂无题集</option>}
            {options.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </Field>
        <label className="row">
          <input
            type="checkbox"
            checked={all}
            onChange={(e) => {
              setAll(e.target.checked);
              setSource("");
            }}
          />
          浏览全部学段与科目
        </label>
      </div>
      {graph ? (
        <TaxonomyExplorer key={graph} subject={graph} selection={selection} basket={basket} choose={choose} onTopic={onTopic} />
      ) : (suggestedGraph || suggestedDataset) && (
        <div className="button-group">
          {suggestedGraph && (
            <Button small onClick={() => setSource("taxonomy-" + suggestedGraph)}>
              浏览知识点与诊断练习
            </Button>
          )}
          {suggestedDataset && (
            <Button small disabled={op.busy} onClick={() => void op.run(() => readSet(suggestedDataset))}>
              读取本学科高考真题
            </Button>
          )}
        </div>
      )}
      {!graph && !!official.length && (
        <div className="resource-card">
          <h3>
            {stage === "高中"
              ? "高考数学 · 试卷正文"
              : "福建中考 · " + subject + "原卷及答案"}
          </h3>
          <p>
            {stage === "高中"
              ? "deekur/gaokaomath 汇编 · 按需下载 PDF。题图可截取，解析可随选题填写。"
              : "福州市教育局发布的整卷，可按页打开并截取单题。"}
          </p>
          <div className="button-group">
            {official.map((section) => {
              const item = papers.find((p) => p.id === section.source)!;
              return (
                <Button
                  small
                  key={item.id}
                  disabled={op.busy}
                  onClick={() => void op.run(() => openOfficial(item, section))}
                >
                  {item.stage === "高中"
                    ? item.year + " " + item.volume + " · " + item.format
                    : item.year + " 年原卷"}
                </Button>
              );
            })}
          </div>
        </div>
      )}
      {dataset && (
        <div className="resource-row">
          <div>
            <Badge>高考真题研究转录</Badge>
            <p>
              OpenLMLab · {dataset.indices.length} 个题目或材料题组 ·
              首次读取后保存在本机
            </p>
          </div>
          {!sets[id] && (
            <Button
              disabled={op.busy}
              onClick={() => void op.run(() => readSet(dataset))}
            >
              {op.busy ? "正在读取…" : "读取真题与答案"}
            </Button>
          )}
        </div>
      )}
      {dataset && (
        <Field label="真题年份">
          <select
            value={selectedYear}
            onChange={(e) => {
              setYear(e.target.value);
              setPage(0);
            }}
          >
            <option value="">所有年份</option>
            {Object.keys(dataset.years)
              .reverse()
              .map((y) => (
                <option key={y}>{y}</option>
              ))}
          </select>
        </Field>
      )}
      {!!rows.length && (
        <>
          <div className="form-grid">
            <Field label="在本题集内搜索">
              <input
                value={query}
                placeholder="题干关键词"
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(0);
                }}
              />
            </Field>
          </div>
          {results.slice(current * 3, current * 3 + 3).map((r, i) => (
            <QuestionCard
              key={r.key}
              question={r.data}
              index={current * 3 + i + 1}
              footer={
                <div className="row between">
                  <span className="subtle tiny">
                    {r.data.source?.split("\n")[0]}
                  </span>
                  <Button
                    small
                    onClick={() => choose(r)}
                    disabled={
                      !basket.some((x) => x.key === r.key) &&
                      basket.length >= 100
                    }
                  >
                    {basket.some((x) => x.key === r.key)
                      ? "撤回选题"
                      : "选入题篮"}
                  </Button>
                </div>
              }
            />
          ))}
          {!results.length && <p>没有匹配的题目。</p>}
          <Pagination
            page={current}
            total={results.length}
            pageSize={3}
            onChange={setPage}
          />
        </>
      )}
      {basket.length > 0 && (
        <div className="resource-card">
          <h3>已选 {basket.length} 题</h3>
          <p>核对题目后入库，所选题将可在组卷中重复使用。</p>
          {basket.map((r, i) => (
            <div className="row between" key={r.key}>
              <span>
                {i + 1}. {r.data.stem.slice(0, 65)}
              </span>
              <Button small tone="ghost" onClick={() => choose(r)}>
                移除
              </Button>
            </div>
          ))}
          <Field label="试卷名称">
            <input
              value={title}
              placeholder={subject + "选题练习"}
              onChange={(e) => setTitle(e.target.value)}
            />
          </Field>
          <div className="button-group">
            <Button small disabled={op.busy} onClick={() => void save(false)}>
              所选题入库
            </Button>
            <Button small disabled={op.busy} onClick={() => void save(true)}>
              生成试卷
            </Button>
          </div>
        </div>
      )}
      <InlineError error={op.error} />
      {pdf && (
        <OfficialReader
          {...pdf}
          onClose={() => setPdf(undefined)}
          onPick={(r) => {
            setBasket((prev) =>
              prev.some((x) => x.key === r.key)
                ? prev
                : prev.length < 100
                  ? [...prev, r]
                  : prev,
            );
          }}
          capacity={100 - basket.length}
        />
      )}
    </Panel>
  );
}
