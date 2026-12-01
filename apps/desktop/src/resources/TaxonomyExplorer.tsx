import { useEffect, useMemo, useState } from "react";
import { taxonomyLicense, taxonomyRepo, taxonomySubjects, type TaxonomyAction, type TaxonomyQuestion,
  type TaxonomyResult, type TaxonomySubject, type TaxonomyTopic } from "@classmemo/shared";
import { bridge } from "../api";
import { Button, Field, InlineError, Pagination } from "../components/ui";
import { useOperation } from "../hooks";
import { QuestionCard } from "../pages/Questions";
import type { ResourceSelection } from "./model";
import type { PickedQuestion } from "./shelf";
import { copyTaxonomyQuestion, figureImage } from "./taxonomy-figures";
import { taxonomyPick } from "./taxonomy-picks";
import { matchingRangeTopics } from "./taxonomy-range";

function Figures({ figures }: { figures: TaxonomyQuestion["figures"] }) {
  try {
    return <div className="taxonomy-figures">{figures.map(f => <figure key={f.label}>
      <img src={figureImage(f.svg).src} alt={f.label} /><figcaption>{f.label}</figcaption>
    </figure>)}</div>;
  } catch {
    return <p role="alert">此题配图暂不支持，请从题源查看。</p>;
  }
}

export function TaxonomyExplorer({ subject, selection, basket, choose, onTopic }: {
  subject: TaxonomySubject; selection: ResourceSelection; basket: PickedQuestion[];
  choose: (row: PickedQuestion) => void; onTopic: (topic: TaxonomyTopic) => void;
}) {
  const [data, setData] = useState<TaxonomyResult>();
  const [checkingLocal, setCheckingLocal] = useState(true);
  const [lookup, setLookup] = useState(""), [selected, setSelected] = useState(""), [page, setPage] = useState(0);
  const [allStages, setAllStages] = useState(false), [notice, setNotice] = useState("");
  const op = useOperation();
  const label = taxonomySubjects[subject];
  useEffect(() => {
    let active = true;
    const native = bridge().taxonomy;
    if (native) void native(subject, "status").then(async status => {
      if (!active) return;
      setData(status);
      if (status.installed) {
        const local = await native(subject, "load");
        if (active) setData(local);
      }
    }).catch(e => { if (active) setNotice(String(e.message || e)); })
      .finally(() => { if (active) setCheckingLocal(false); });
    else setCheckingLocal(false);
    return () => { active = false; };
  }, [subject]);
  async function act(action: TaxonomyAction) {
    const native = bridge().taxonomy;
    if (!native) throw Error("当前工作台未连接知识图谱数据源。");
    setNotice("");
    const next = await native(subject, action, action === "update" ? data?.available : undefined);
    if (action === "check") {
      if (data?.questions && next.commit !== data.commit) {
        const refreshed = await native(subject, "load");
        setData({ ...refreshed, available: next.available });
      } else setData(old => ({ ...old, ...next }));
      setNotice(next.available ? "发现新版 " + next.available : "当前已是上游最新正式版。");
    } else {
      setData(next);
      setPage(0);
    }
  }
  const terms = lookup.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const topics = (data?.topics || []).filter(t => (allStages || t.stage === selection.stage) &&
    terms.every(term => [t.name, t.id, t.chapter, t.domain, t.grade].join(" ").toLowerCase().includes(term)));
  const matches = useMemo(() => matchingRangeTopics(data?.topics || [], subject, selection),
    [data?.topics, subject, selection]);
  const visibleTopics = new Set(topics.map(t => t.id));
  const related = matches.filter(match => visibleTopics.has(match.topic.id));
  const relatedIds = new Set(related.map(match => match.topic.id));
  const others = topics.filter(t => !relatedIds.has(t.id));
  const topic = topics.find(t => t.id === selected) || related[0]?.topic ||
    (terms.length ? topics.find(t => t.grade === selection.grade) || topics[0] : undefined);
  const reason = related.find(match => match.topic.id === topic?.id)?.reason;
  const questions = useMemo(() => data?.questions?.filter(q => q.topicId === topic?.id) || [], [data?.questions, topic?.id]);
  const current = Math.min(page, Math.max(0, Math.ceil(questions.length / 3) - 1));
  function selectTopic(id: string) { setSelected(id); setPage(0); }
  function openLink(event: React.MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    const url = event.currentTarget.href;
    void op.run(() => bridge().openExternal(url));
  }
  return <section className="resource-card taxonomy-explorer" aria-label="学科知识点与诊断练习"
    onCopy={event => {
      const text = window.getSelection()?.toString();
      if (!text || !data?.commit) return;
      event.preventDefault();
      event.clipboardData.setData("text/plain", text + "\n\n" + taxonomyRepo + "/tree/" + data.commit +
        " · " + data.version + " · CC BY-NC 4.0 · " + taxonomyLicense);
    }}>
    <div className="taxonomy-heading">
      <div>
        <h3>{label}知识点与诊断练习</h3>
        <p>题目和参考答案由 AI 编写，未经教师审核。</p>
      </div>
      <div className="button-group">
        {!data?.questions && (checkingLocal ? <p role="status">正在读取本机记录…</p> :
          <Button small tone="primary" disabled={op.busy} onClick={() => void op.run(() => act("load"))}>
            {op.busy ? "正在读取…" : data?.installed ? "读取本机" + label + "知识点与题目" : "下载" + label + "知识点与题目"}
          </Button>)}
        <Button small disabled={op.busy || checkingLocal} onClick={() => void op.run(() => act("check"))}>
          检查数据更新
        </Button>
        {data?.available && <Button small disabled={op.busy} onClick={() => void op.run(() => act("update"))}>
          使用 {data.available}
        </Button>}
        {data?.previous && <Button small disabled={op.busy} onClick={() => void op.run(() => act("rollback"))}>
          切换到 {data.previous}
        </Button>}
      </div>
    </div>
    <div className="taxonomy-source">
      <a href={data?.commit ? taxonomyRepo + "/blob/" + data.commit + "/data/questions/" + subject + ".json" : taxonomyRepo}
        onClick={openLink}>题源 · xiaoyang111222</a>
      <a href={taxonomyLicense} onClick={openLink} aria-label="CC BY-NC 4.0 署名非商业许可">CC BY-NC 4.0</a>
      {data?.version && <span>{data.version}</span>}
    </div>
    {!!notice && <p role="status">{notice}</p>}<InlineError error={op.error}/>
    {data?.topics && <>
      <p>{label}共 {data.topics.length} 个知识点 · {data.questions?.length} 道诊断练习 · 已存本机</p>
      <div className="form-grid">
        <Field label="查找知识点"><input value={lookup} placeholder="名称、章节、年级或知识点编号"
          onChange={e => { setLookup(e.target.value); selectTopic(""); }} /></Field>
        <Field label="知识图谱知识点"><select value={topic?.id || ""} onChange={e => selectTopic(e.target.value)}>
          {!topic && <option value="">{topics.length ? "选择知识点" : "未找到知识点"}</option>}
          {!!related.length && <optgroup label="匹配当前备课范围">{related.map(({topic: t}) =>
            <option key={t.id} value={t.id}>{t.grade} · {t.name}</option>)}</optgroup>}
          {!!others.length && <optgroup label={related.length ? "其他知识点" : "知识点"}>{others.map(t =>
            <option key={t.id} value={t.id}>{t.grade} · {t.name}</option>)}</optgroup>}</select></Field>
      </div>
      <label className="checkbox-label"><input type="checkbox" checked={allStages}
        onChange={e => { setAllStages(e.target.checked); setPage(0); }} />查看{label}全部学段</label>
      {topic ? <>
        <h4>{topic.name}</h4><p>{topic.chapter}</p>
        {reason && <p className="subtle">{reason}</p>}
        <details><summary>掌握标准与先修知识点</summary>
          <p>{topic.description}</p>
          <ul>{topic.mastery.map(m => <li key={m}>{m}</li>)}</ul>
          <p>{topic.standards.length ? "上游课标映射　" + topic.standards.join("、") : "上游未提供课标映射。"}</p>
          {topic.prerequisites.length ? <div className="button-group">{topic.prerequisites.map(p => {
            const linked = data.topics!.some(t => t.id === p.id);
            return <Button small key={p.id} disabled={!linked} onClick={() => {
              setAllStages(true); setLookup(""); selectTopic(p.id);
            }}>{p.name}（{p.strength === "hard" ? "先修" : "建议"}）</Button>;
          })}</div> : <p>上游未列先修知识点。</p>}
        </details>
        {topic.stage === selection.stage && label === selection.subject &&
          <Button small onClick={() => onTopic(topic)}>加入当前备课范围</Button>}
        {questions.slice(current * 3, current * 3 + 3).map((q, i) => {
          const row = taxonomyPick(subject, topic, q, data.version, data.commit);
          const chosen = basket.some(b => b.key === row.key);
          return <QuestionCard key={row.key + data.commit} question={row.data} index={current * 3 + i + 1}
            figures={q.figures.length ? <Figures figures={q.figures}/> : undefined}
            footer={<div className="row between"><span className="subtle tiny">{q.id}</span>
              <div className="button-group">
              <Button small tone="ghost" onClick={() => void op.run(async () =>
                copyTaxonomyQuestion(q, row.data.source!), "已复制题目与来源")}>复制题目</Button>
              <Button small disabled={!chosen && basket.length >= 100} onClick={() => choose(row)}>
                {chosen ? "撤回选题" : "选入题篮"}</Button></div></div>} />;
        })}
        <Pagination label="知识点练习分页" page={page} unit="道" total={questions.length} pageSize={3} onChange={setPage}/>
      </> : <p>{!topics.length ? "当前学段和搜索条件下没有知识点，可切换学段或修改搜索词。" :
        label === selection.subject && (selection.knowledgePoints.length || selection.chapter.trim())
          ? "未匹配到当前备课范围。选择或搜索知识点可查看诊断练习。"
          : "选择或搜索知识点，查看该知识点的诊断练习。"}</p>}
    </>}
  </section>;
}
