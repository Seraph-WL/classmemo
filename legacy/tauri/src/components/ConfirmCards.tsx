import { useEffect, useRef, useState } from "react";
import type { EventCard, PickCandidate } from "../lib/ipc";
import DatePicker from "./DatePicker";

/** 老师对一张卡的处置结果(决定 confirm 时该卡如何落库)。 */
export type Resolution =
  | { type: "bound"; student_id: number; student_name: string }
  | { type: "candidate"; name: string } // 留档为候选(pending)
  | { type: "new_student"; name: string } // 「新建学生」延后到确认保存才真正建库(事务内建)
  | { type: "skip" }; // 忽略,不写

/** 卡片初始处置:已绑定→bound;候选→candidate;选择器→未定(null,须老师点)。 */
export function initialResolution(card: EventCard): Resolution | null {
  switch (card.binding.kind) {
    case "bound":
      return { type: "bound", student_id: card.binding.student_id, student_name: card.binding.student_name };
    case "candidate":
      return { type: "candidate", name: card.binding.name };
    case "picker":
      return null;
  }
}

const SEV_LABEL: Record<string, string> = { low: "低", mid: "中", high: "高" };
const SEV_CYCLE = ["low", "mid", "high"];

// 受控标签词表(11 项,照抄 parser.rs system prompt 的唯一出处 / ManualEventModal
// 同款):确认页标签可增删改(原为只读 <span>),「+ 标签」只从这份
// 词表里补(不在词表里的 AI 旧标签仍可删),保证前后端「能选的标签」一致。
const TAG_VOCAB = [
  "作业", "课堂参与", "专注度", "知识掌握", "学习态度",
  "情绪状态", "纪律", "同伴关系", "家长沟通", "出勤", "其他",
];

export default function ConfirmCards(props: {
  cards: EventCard[];
  resolutions: (Resolution | null)[];
  /** 当前班级学生(候选卡「关联已有」下拉用)。 */
  classStudents: { id: number; name: string }[];
  onEditCard: (index: number, patch: Partial<EventCard>) => void;
  onResolve: (index: number, r: Resolution) => void;
  /** 面板窗口(PanelWindow.tsx)传入 `.panel-card` 节点,让待办截止日的
   * `<DatePicker>` 浮层挂在其 DOM 子树内(见 Select.tsx/DatePicker.tsx
   * 顶部注释的多窗口约束);主窗口(InboxPage.tsx)不传,用默认行为。 */
  portalContainer?: HTMLElement | null;
}) {
  return (
    <div className="confirm-scroll">
      {props.cards.map((card, i) => (
        <CardRow
          key={i}
          card={card}
          resolution={props.resolutions[i]}
          classStudents={props.classStudents}
          onEdit={(patch) => props.onEditCard(i, patch)}
          onResolve={(r) => props.onResolve(i, r)}
          portalContainer={props.portalContainer}
        />
      ))}
      {/* 确认卡在面板窗口(panel.css)和主窗口待整理页(main.css)两处渲染,
          新增的「已处理」反馈行 + 标签增删控件走组件自带 <style>(挂当前
          document),免在两份样式表各写一份、也不会漂移。变量全取 theme.css。 */}
      <style>{CARD_CSS}</style>
    </div>
  );
}

function CardRow(props: {
  card: EventCard;
  resolution: Resolution | null;
  classStudents: { id: number; name: string }[];
  onEdit: (patch: Partial<EventCard>) => void;
  onResolve: (r: Resolution) => void;
  portalContainer?: HTMLElement | null;
}) {
  const { card, resolution } = props;
  const sentimentClass = card.sentiment === "negative" ? "neg" : card.sentiment === "positive" ? "pos" : "";
  const unresolved = resolution === null;
  const cardClass = unresolved ? "card cand" : `card ${sentimentClass}`;

  // 人物名字可编辑(修 ASR 同音错「李明→李宁」无法改):未绑定卡(candidate/
  // picker)上的默认名 = candidate 的 name,否则(picker/其它)= person_ref。
  // 用 ref 记录上一次的默认值,只在它真的变化时(重新解析换了一整批卡 /
  // 切班重跑 matcher 换了 binding)才重置本地编辑值,不会打断老师正在打的字
  // (同一张卡的其它字段变化 —— 严重度轮换等 —— 不改变 defaultName,不会重置)。
  // 卡片本地 UI 态:改后的人名 / 确认后「更改」重开态(C) / 「+标签」词表开合(D) /
  // picker「都不是?」手动区开合。默认名:未绑定卡上 candidate 取其 name,
  // 否则取 person_ref(可编辑修 ASR 同音错「李明→李宁」)。
  const defaultName = card.binding.kind === "candidate" ? card.binding.name : card.person_ref;
  const [editedName, setEditedName] = useState(defaultName);
  const [editing, setEditing] = useState(false);
  const [showTagPicker, setShowTagPicker] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);

  // 卡片身份 = 绑定类型 + 默认名。重新解析换一整批卡 / 切班重跑 matcher 换了
  // binding 时(CardRow 以 key={i} 复用、实例不重新挂载),据此把随卡走的本地态
  // **全部复位**——否则上一张卡展开过的「都不是?」/「+标签」/「更改」态会串到
  // 新卡。同一张卡内的字段变化(严重度轮换 / 摘要编辑等)不改身份、
  // 不复位,不打断老师正在打的字。
  const cardKey = `${card.binding.kind}|${defaultName}`;
  const prevKeyRef = useRef(cardKey);
  useEffect(() => {
    if (prevKeyRef.current !== cardKey) {
      prevKeyRef.current = cardKey;
      setEditedName(defaultName);
      setEditing(false);
      setShowTagPicker(false);
      setManualOpen(false);
    }
  }, [cardKey, defaultName]);

  // 候选/选择器卡做出「确定」处置(关联已有 / 新建 / 忽略)后收起选择
  // 控件、改显「✓ 已… · 更改」;留档为候选(candidate 默认)不算确定、仍展开。
  const decided =
    resolution?.type === "bound" || resolution?.type === "new_student" || resolution?.type === "skip";
  const showResolved = decided && !editing;
  const resolveAndClose = (r: Resolution) => {
    props.onResolve(r);
    setEditing(false);
  };

  return (
    <div className={cardClass}>
      <div className="card-top">
        <span className="stu-name">{stuLabel(resolution, editedName)}</span>
        {card.parent_feedback && <span className="chip plain">家长称呼</span>}
      </div>

      {/* 选择器/候选:未确定时展开选择控件;做出确定处置后收起为确认态行。
          picker 才有 candidates 待选按钮,candidate 只给改名/关联/
          新建/忽略。 */}
      {(card.binding.kind === "picker" || card.binding.kind === "candidate") &&
        (showResolved ? (
          <div className="cc-resolved">
            <span className="cc-resolved-mark">✓ {resolvedLabel(resolution!)}</span>
            <button className="link" onClick={() => setEditing(true)}>更改</button>
          </div>
        ) : (
          <div className="inbox-ops">
            {card.binding.kind === "picker" ? (
              <>
                <div className="q">{pickerHint(card.binding.reason)}</div>
                {card.binding.candidates.map((c: PickCandidate) => {
                  const on = resolution?.type === "bound" && resolution.student_id === c.student_id;
                  return (
                    <button
                      key={c.student_id}
                      className={`cand-op${on ? " on" : ""}`}
                      onClick={() => resolveAndClose({ type: "bound", student_id: c.student_id, student_name: c.name })}
                    >
                      <b>{c.name}</b> · {c.hint}
                    </button>
                  );
                })}
                {/* 都不是上面这些?才展开手动改名/关联本班/新建/忽略(默认收起,
                    避免预填同名的姓名框与候选按钮看着重复)。 */}
                {manualOpen ? (
                  <UnboundOps
                    editedName={editedName}
                    onNameChange={setEditedName}
                    classStudents={props.classStudents}
                    onResolve={resolveAndClose}
                  />
                ) : (
                  <button className="link" onClick={() => setManualOpen(true)}>
                    都不是?改名 / 关联本班 / 新建 / 忽略
                  </button>
                )}
              </>
            ) : (
              /* 候选卡(matcher 只留了候选、无待选按钮):手动区就是主 UI,直接展开。 */
              <UnboundOps
                editedName={editedName}
                onNameChange={setEditedName}
                classStudents={props.classStudents}
                onResolve={resolveAndClose}
              />
            )}
          </div>
        ))}

      {/* 摘要:受控 textarea(修「改了不生效」——原 contentEditable+onBlur 不可靠, */}
      {/* iOS/部分浏览器下 onBlur 时机不稳,失去焦点前的编辑可能丢失)。 */}
      <textarea
        className="card-sum"
        value={card.summary}
        onChange={(e) => props.onEdit({ summary: e.target.value })}
      />

      {/* 标签(可删 × / 加「+ 标签」从受控词表选)+ 严重度(点击轮换) */}
      <div className="chips">
        {card.tags.map((t, ti) => (
          <span key={ti} className="chip tag">
            {t}
            <button
              className="chip-x"
              title="移除标签"
              onClick={() => props.onEdit({ tags: card.tags.filter((_, j) => j !== ti) })}
            >
              ×
            </button>
          </span>
        ))}
        <button className="cc-tag-add" onClick={() => setShowTagPicker((v) => !v)}>＋标签</button>
        <button
          className={`chip sev-${card.severity}`}
          onClick={() => props.onEdit({ severity: SEV_CYCLE[(SEV_CYCLE.indexOf(card.severity) + 1) % 3] })}
        >
          严重度 · {SEV_LABEL[card.severity] ?? card.severity}
        </button>
      </div>
      {showTagPicker && (
        <div className="cc-tag-vocab">
          {TAG_VOCAB.filter((t) => !card.tags.includes(t)).map((t) => (
            <button key={t} className="cc-tag-opt" onClick={() => props.onEdit({ tags: [...card.tags, t] })}>
              {t}
            </button>
          ))}
          {TAG_VOCAB.every((t) => card.tags.includes(t)) && <span className="q">已全部添加</span>}
        </div>
      )}

      {/* 待办:可编辑内容 + 截止日(原只读 chip 改不了)。没有待办时给一个轻量
          「+ 加待办」入口;删除用旁边的小 × (chip-x)。 */}
      {card.todo ? (
        <div className="todo-edit">
          <input
            className="todo-in"
            value={card.todo.content}
            onChange={(e) => props.onEdit({ todo: { content: e.target.value, due_at: card.todo!.due_at } })}
            placeholder="待办内容"
          />
          <DatePicker
            style={{ fontSize: 12, padding: "4px 8px" }}
            value={card.todo.due_at}
            onChange={(due_at) => props.onEdit({ todo: { content: card.todo!.content, due_at } })}
            placeholder="截止日"
            portalContainer={props.portalContainer}
            withTime
          />
          <button className="chip-x" onClick={() => props.onEdit({ todo: null })} title="删除待办">×</button>
        </div>
      ) : (
        <button className="link" onClick={() => props.onEdit({ todo: { content: "", due_at: null } })}>
          + 加待办
        </button>
      )}
    </div>
  );
}

/** 未绑定卡(candidate/picker)共用的操作区:**一个**姓名框(听错可改)→ 下方
 * 直接列当前班里按该名字匹配到的学生(点即关联)/ 新建学生(用框里的名字)/
 * 忽略。原先"改名框"与"关联搜索框"是两个都预填同名的输入框,一个
 * 名字显示成两三处、老师看懵;合并成单框驱动匹配,消除重复。「新建学生」不
 * 当场 `createStudent`,只记 `new_student`,真正建库延后到确认保存事务内。 */
function UnboundOps(props: {
  editedName: string;
  onNameChange: (name: string) => void;
  classStudents: { id: number; name: string }[];
  onResolve: (r: Resolution) => void;
}) {
  const q = props.editedName.trim();
  // 用姓名框的值即时匹配当前班学生(最多 6 个),不再另开一个搜索框。
  const hits = q ? props.classStudents.filter((s) => s.name.includes(q)).slice(0, 6) : [];
  return (
    <>
      <div className="name-row">
        <input
          className="assoc-in"
          value={props.editedName}
          onChange={(e) => props.onNameChange(e.target.value)}
          placeholder="姓名(听错可改;下方可关联已有或新建)"
        />
      </div>
      {hits.map((s) => (
        <button
          key={s.id}
          className="cand-op"
          onClick={() => props.onResolve({ type: "bound", student_id: s.id, student_name: s.name })}
        >
          关联「{s.name}」
        </button>
      ))}
      <button
        className="cand-op ghost"
        disabled={!q}
        onClick={() => props.onResolve({ type: "new_student", name: q })}
      >
        新建学生
      </button>
      <button className="cand-op ghost" onClick={() => props.onResolve({ type: "skip" })}>忽略</button>
    </>
  );
}

function stuLabel(r: Resolution | null, editedName: string): string {
  if (r?.type === "bound") return r.student_name;
  if (r?.type === "new_student") return r.name;
  if (r?.type === "skip") return `${editedName}(忽略)`;
  return editedName;
}
function pickerHint(reason: string): string {
  if (reason === "same_name") return "当前班有同名学生,请选择:";
  if (reason === "homophone") return "疑似同音,请确认是谁:";
  return "在其他班级找到,请确认:";
}
/** 已确定处置的确认态文案。candidate(留档为候选)不算确定、不进
 * 这个分支,兜底返回空串。 */
function resolvedLabel(r: Resolution): string {
  if (r.type === "bound") return `已关联 ${r.student_name}`;
  if (r.type === "new_student") return `新建学生 ${r.name}`;
  if (r.type === "skip") return "已忽略";
  return "";
}

// 确认态反馈行 + 标签增删控件 + 选中候选高亮的样式。挂在
// ConfirmCards 组件内的 <style>,跟随渲染进面板/主窗口任一 document,变量全取
// theme.css(与 ManualEventModal 同款调色板:--teal*/--line*/--surface-2)。
const CARD_CSS = `
.cc-resolved {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 2px 0 6px;
  font-size: 12.5px;
}
.cc-resolved-mark { color: var(--teal-deep); font-weight: 600; }
.cand-op.on {
  border-color: var(--teal);
  background: var(--teal-ghost);
  color: var(--teal-deep);
  font-weight: 600;
}
.cc-tag-add {
  border: 1px dashed var(--line-2);
  background: transparent;
  color: var(--ink-2);
  border-radius: 999px;
  padding: 2px 9px;
  font-family: var(--sans);
  font-size: 12px;
  cursor: pointer;
}
.cc-tag-add:hover { border-color: var(--teal); color: var(--teal); }
.cc-tag-vocab {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0 0 8px;
}
.cc-tag-opt {
  border: 1px solid var(--line);
  background: var(--surface-2);
  color: var(--ink-2);
  border-radius: 999px;
  padding: 3px 10px;
  font-family: var(--sans);
  font-size: 12px;
  cursor: pointer;
}
.cc-tag-opt:hover {
  border-color: var(--teal);
  color: var(--teal-deep);
  background: var(--teal-ghost);
}
`;
