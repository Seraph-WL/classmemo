import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { cmd, onEvent } from "../lib/ipc";
import { isBlankTranscript } from "../lib/stripVisibility";
import { primeSoundSettings, playSaveSuccessSound, warmAudio } from "../lib/sound";
import type { Class, EventCard, ConfirmEvent, ParsedEvent, ParseSession, Student } from "../lib/ipc";
import ConfirmCards, { initialResolution, type Resolution } from "../components/ConfirmCards";
import InputModal from "../components/InputModal";
import Select from "../components/Select";
import "./panel.css";

// 班级切换器"未选班级"选项的哨兵值:Radix Select 把空字符串 "" 保留为内部
// "未选中"语义(会触发 placeholder 展示,而不是显示"未选班级"这个真实选项的
// label),所以本地用一个不可能撞上真实 classId 字符串化结果的哨兵值代替 "",
// 只在与 <Select> 交互的这一层做换算,switchClass/pickClass 等业务函数的
// number|null 语义完全不变。
const NO_CLASS_VALUE = "__none__";

const STICKY_CLASS_KEY = "classmemo.currentClassId";

// 悬浮球必须永不与面板同屏可见:面板显示时藏球,面板收起时把球请回来。
// `.catch(() => {})` 让缺失/尚未建好的 ball 窗口(或权限缺口)永远不会
// 拖垮面板自身。
//
// `showBallEnabled` 镜像 `show_ball` 配置项:用户在通用设置里关掉“显示
// 悬浮球”后,这套协调逻辑绝不能因为一次录音/解析结束就把球强行显示回来。
// 挂载时从 `get_config` 读一次初值,并经 `settings:changed` 保持同步(见下方
// effect)——放在模块级是因为 `hideBall`/`showBall` 既被 effect 调用,也被
// 面板内的“取消/存待整理/确认保存”等收起动作调用。
let showBallEnabled = true;

const hideBall = () => {
  WebviewWindow.getByLabel("ball")
    .then((ball) => ball?.hide())
    .catch(() => {});
};
const showBall = () => {
  if (!showBallEnabled) return;
  WebviewWindow.getByLabel("ball")
    .then((ball) => ball?.show())
    .catch(() => {});
};

type Phase = "input" | "processing" | "confirm" | "failed";

export default function PanelWindow() {
  const [phase, setPhase] = useState<Phase>("input");
  const [classes, setClasses] = useState<Class[]>([]);
  const [classId, setClassId] = useState<number | null>(null);
  const [transcript, setTranscript] = useState("");
  const [session, setSession] = useState<ParseSession | null>(null);
  const [cards, setCards] = useState<EventCard[]>([]);
  const [resolutions, setResolutions] = useState<(Resolution | null)[]>([]);
  const [classStudents, setClassStudents] = useState<{ id: number; name: string }[]>([]);
  const [showNewClass, setShowNewClass] = useState(false);
  // D:已保存数据可编辑——确认页班级切换器旁加一个改名入口,复用
  // InputModal + cmd.updateClass,未选班级时不显示(没有可改的对象)。
  const [showRenameClass, setShowRenameClass] = useState(false);
  const engineRef = useRef("");
  // 确认态「重新解析」要用原始来源重跑一次解析(不能硬编码 voice)——
  // 确认态既可能由麦克风语音结果进入,也可能由手动输入文字「整理」进入。
  // 每次真正发起解析(runParse)时都会先把来源写进这个 ref,reparse() 读取
  // 它作为本次重跑的 source。
  const sourceRef = useRef<"voice" | "text">("text");
  // 进入 input 态待解析文本的来源:语音转写完先停在**可编辑**输入态
  // 让老师复核/纠正 ASR 听错的字,点「整理」时才按这个来源真正解析——之前语音
  // 说完直接自动解析,处理中那个可编辑框改了也不生效,很乱。语音来的置 "voice"
  // (取消语义仍可恢复),手动打字默认 "text"。resetToInput 归位到 "text"。
  const pendingSourceRef = useRef<"voice" | "text">("text");
  // 处理中被用户「取消」的标志:原文已由 parse_transcript「先落库」
  // (raw-first)为 pending、在「待整理」可恢复,所以处理中关闭是安全的。
  // 置位后,即便这次解析随后返回成功也不再切到确认态(窗口已收起,避免下次
  // 打开弹出过期的确认页)。每次发起 runParse 时复位。
  const cancelledRef = useRef(false);
  // `asr:result` 订阅在挂载时的空依赖 effect 里注册一次,闭包捕获的
  // `runParse` 永远读挂载那一刻的 `classId`(初始为 null,`reloadClasses()`
  // 之后才异步 setClassId)。用 ref 镜像当前班级 id,让语音路径下的
  // `runParse` 也能读到最新值,而不必让 effect 重新订阅(那样会导致
  // 事件处理器反复解绑/重订阅)。所有 `setClassId(x)` 调用点都须同步
  // 写 `classIdRef.current = x`。
  const classIdRef = useRef<number | null>(null);
  // `.panel-card` 的真实 DOM 节点(用 state 而非 useRef,好让它就位后触发
  // 一次重渲染):挂载后交给下面班级切换器 <Select> 的 `portalContainer`,
  // 让下拉浮层挂在 `.panel-card` 的 DOM 子树内,而不是 Radix 默认的当前
  // 窗口 document.body——沿用 Select.tsx 顶部注释记录的那条面板窗口专属
  // 约束(`.panel-card` 靠 -webkit-mask-image 裁圆角,浮层不该 portal 逃出
  // 它的 DOM 子树,与本文件底部 InputModal 的同款约束同一条道理)。
  const [panelCardEl, setPanelCardEl] = useState<HTMLDivElement | null>(null);

  // 初始化:配置(show_ball + asr_engine)+ 班级列表 + 粘性当前班。
  useEffect(() => {
    // 已接受的竞态:挂载到 getConfig 返回之间 showBallEnabled 短暂停留在
    // 默认值 true——IPC 配置读取远快于任何人为触发的录音流程,实际到不了。
    cmd
      .getConfig()
      .then((c) => {
        showBallEnabled = c.show_ball;
        engineRef.current = c.asr_engine;
      })
      .catch(() => {});
    // 面板窗口是独立 webview,`sound.ts` 的模块级状态不与 BallWindow 共享,
    // 需要自己补一次「保存成功」提示音要用的 play_sounds 配置读取/同步。
    primeSoundSettings();
    reloadClasses();
    const subs = [
      onEvent<{ show_ball?: boolean }>("settings:changed", (p) => {
        if (typeof p.show_ball === "boolean") showBallEnabled = p.show_ball;
      }),
      onEvent<{ state: string }>("recorder:state", async (p) => {
        if (p.state === "recording") {
          // 新一段录音开始:回到输入态、收起面板、让位给悬浮球。
          resetToInput();
          await getCurrentWindow().hide();
          showBall();
        }
      }),
      // 语音终态结果:非空 → 弹面板并直接进解析(沿用既有体验,悬浮球
      // 让位);空(轻点空录音 / 没听清)→ 不弹面板,面板保持收起、悬浮球
      // 留在空闲态,轻提示交给录音条(见 StripWindow)。空判定复用
      // `isBlankTranscript`(与 StripWindow 同一套判据,单测见
      // stripVisibility.test.ts)。
      onEvent<{ text: string }>("asr:result", async (p) => {
        const raw = p.text ?? "";
        if (isBlankTranscript(raw)) return;
        const text = raw.trim();
        // 不再自动解析。把转写结果放进**可编辑**输入态,老师可先改
        // 掉 ASR 听错的字,再点「整理」按语音来源解析(pendingSourceRef=voice)。
        setTranscript(text);
        setPhase("input");
        pendingSourceRef.current = "voice";
        const win = getCurrentWindow();
        await win.show();
        await win.setFocus();
        hideBall();
      }),
    ];
    return () => {
      subs.forEach((s) => s.then((un) => un()));
    };
  }, []);

  async function reloadClasses() {
    const list = await cmd.listClasses().catch(() => [] as Class[]);
    setClasses(list);
    const sticky = Number(localStorage.getItem(STICKY_CLASS_KEY) ?? "");
    const pick = list.find((c) => c.id === sticky)?.id ?? list[0]?.id ?? null;
    setClassId(pick);
    classIdRef.current = pick;
  }

  function resetToInput() {
    setPhase("input");
    setSession(null);
    setCards([]);
    setResolutions([]);
    setTranscript("");
    pendingSourceRef.current = "text";
  }

  function pickClass(id: number | null) {
    setClassId(id);
    classIdRef.current = id;
    if (id != null) localStorage.setItem(STICKY_CLASS_KEY, String(id));
  }

  function newClassInline() {
    setShowNewClass(true);
  }
  async function submitNewClass(name: string) {
    setShowNewClass(false);
    const id = await cmd.createClass(name).catch((e) => {
      alert(`新建失败:${e}`);
      return null;
    });
    if (id != null) {
      await reloadClasses();
      await switchClass(id);
    }
  }

  const currentClass = classes.find((c) => c.id === classId) ?? null;
  function renameClassInline() {
    if (currentClass) setShowRenameClass(true);
  }
  async function submitRenameClass(name: string) {
    setShowRenameClass(false);
    if (!currentClass) return;
    await cmd.updateClass(currentClass.id, name, currentClass.note).catch((e) => alert(`改名失败:${e}`));
    await reloadClasses();
  }

  // 解析:落库 → parse_transcript;成功进确认态,失败提示已存待整理。
  async function runParse(text: string, source: "voice" | "text") {
    sourceRef.current = source;
    cancelledRef.current = false;
    setPhase("processing");
    try {
      const s = await cmd.parseTranscript({
        raw_text: text,
        source,
        class_id: classIdRef.current,
        asr_engine: engineRef.current,
      });
      // 处理中被取消:原文已「先落库」为 pending、在「待整理」可
      // 恢复;这里丢弃本次解析结果,不切确认态(窗口已收起)。
      if (cancelledRef.current) return;
      setSession(s);
      if (!s.parse_ok) {
        // 解析失败原先直接 alert + 收起面板,识别结果
        // "突然就关掉了",体验很差。改为停在面板内的失败态——原文仍留在
        // 输入框里(不清空),用户可原地重新解析,也可以手动关闭(此时才
        // 真正落到「待整理」,行为与之前一致)。
        setPhase("failed");
        return;
      }
      setCards(s.cards);
      setResolutions(s.cards.map(initialResolution));
      await loadClassStudents(classIdRef.current);
      setPhase("confirm");
    } catch (e) {
      alert(`解析出错:${e}`);
      setPhase("input");
    }
  }

  async function loadClassStudents(cid: number | null) {
    if (cid == null) {
      setClassStudents([]);
      return;
    }
    // 复用学生列表命令;此处只取当前班 id+name。
    const list = await cmd.listStudents(cid, null).catch(() => [] as Student[]);
    setClassStudents(list.map((s) => ({ id: s.id, name: s.name })));
  }

  // 切班:只重跑 matcher(不重调 LLM)。回传当前(已编辑)事件。
  async function switchClass(cid: number | null) {
    pickClass(cid);
    if (phase !== "confirm") {
      await loadClassStudents(cid);
      return;
    }
    const events: ParsedEvent[] = cards.map(toParsedEvent);
    const fresh = await cmd.matchPersons({ events, class_id: cid }).catch(() => cards);
    setCards(fresh);
    setResolutions(fresh.map(initialResolution));
    await loadClassStudents(cid);
  }

  const editCard = (i: number, patch: Partial<EventCard>) =>
    setCards((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const resolve = (i: number, r: Resolution) =>
    setResolutions((rs) => rs.map((x, j) => (j === i ? r : x)));

  // 「新建学生」延后到确认保存才真正建库(修误点/重新解析留孤儿学生):
  // ConfirmCards 点「新建学生」只把处置结果记为 new_student(见 save() 的
  // 映射 + 班级守卫),不再在这里当场调 cmd.createStudent。
  async function save() {
    // 必须在第一个 await 之前、同步调用:WKWebView 的自动播放策略要求
    // AudioContext 的创建/恢复发生在真实用户手势里,而这个按钮点击就是
    // 那个手势——晚到 confirmRecords 的 await 之后就已经脱离手势上下文。
    warmAudio();
    if (!session) return;
    if (resolutions.some((r) => r === null)) {
      alert("还有未处理的人物,请先在卡片里点选或忽略。");
      return;
    }
    if (resolutions.some((r) => r?.type === "new_student") && classId == null) {
      alert("新建学生需先选班级");
      return;
    }
    const events: ConfirmEvent[] = cards.map((c, i) => {
      const r = resolutions[i]!;
      return {
        student_id: r.type === "bound" ? r.student_id : null,
        candidate_name: r.type === "candidate" ? r.name : null,
        new_student_name: r.type === "new_student" ? r.name : null,
        summary: c.summary,
        tags: c.tags,
        severity: c.severity,
        sentiment: c.sentiment,
        occurred_at: c.occurred_at,
        todo: c.todo ? { content: c.todo.content, due_at: c.todo.due_at } : null,
        skip: r.type === "skip",
      };
    });
    try {
      await cmd.confirmRecords({ record_id: session.record_id, class_id: classId, events });
      playSaveSuccessSound();
      resetToInput();
      await closePanel();
    } catch (e) {
      alert(`保存失败:${e}`);
    }
  }

  // 重新解析:只是拿保留的原文按原始来源(sourceRef)重跑一次
  // parse_transcript,不主动作废这次的旧 pending 记录——旧记录留着无害
  // (「待整理」只列 inbox 状态的记录,pending 不可见),清理留给后续统一
  // 处理待整理孤儿记录时一并做。
  async function reparse() {
    await runParse(transcript, sourceRef.current);
  }
  // 失败态里的「关闭」:此时才真正收起面板(原文此前已由 parse_transcript
  // 存入 inbox,与旧的 alert 分支行为一致),重置输入态供下次唤起面板使用。
  async function dismissFailure() {
    resetToInput();
    await closePanel();
  }
  // 处理中「取消」:置取消标志(让随后返回的解析结果被丢弃)、
  // 收起面板。原文此前已由 parse_transcript 落库为 pending,「待整理」可见可
  // 恢复,无需在此显式 park(此刻多半还没拿到 session.record_id)。
  async function cancelProcessing() {
    cancelledRef.current = true;
    resetToInput();
    await closePanel();
  }
  // 存待整理(底栏):原始记录转 inbox,稍后可在「待整理」重来。
  async function park() {
    if (session) await cmd.parkRecord(session.record_id).catch(() => {});
    resetToInput();
    await closePanel();
  }
  // 取消(底栏):语音记录转待整理(可恢复)、文字记录直接丢弃——
  // cancel_record 的语义正是如此(USER DECISION 2026-07-12)。
  async function cancel() {
    if (session) await cmd.cancelRecord(session.record_id).catch(() => {});
    resetToInput();
    await closePanel();
  }
  async function closePanel() {
    await getCurrentWindow().hide();
    showBall();
  }

  const noClass = classId == null;

  return (
    <div className="panel-card" ref={setPanelCardEl}>
      {/* 头部为拖拽区。data-tauri-drag-region 只对元素本身生效(子元素不
          继承),所以 span 也要标注;header 内的班级切换器 <Select> 未标注
          该属性,点击/选择行为不受拖拽区影响。 */}
      <div className="panel-head" data-tauri-drag-region>
        {/* .panel-head 用 justify-content:space-between 只认两个直接子元素
            (左/右两端);改名铅笔按钮塞进 Select 和 state-chip 之间,须与
            Select 包一层 flex 容器,否则 space-between 会把它挤到中间,
            state-chip 反而贴不到右边缘。 */}
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Select
            style={{ width: "auto" }}
            ariaLabel="切换班级"
            value={classId != null ? String(classId) : NO_CLASS_VALUE}
            onChange={(v) => switchClass(v === NO_CLASS_VALUE ? null : Number(v))}
            options={[
              { value: NO_CLASS_VALUE, label: "未选班级" },
              ...classes.map((c) => ({ value: String(c.id), label: c.name })),
            ]}
            portalContainer={panelCardEl}
          />
          {currentClass && (
            <button className="panel-icon-btn" title="改班级名称" onClick={renameClassInline}>
              ✏️
            </button>
          )}
        </div>
        <span className="state-chip" data-tauri-drag-region>
          {phase === "processing"
            ? "AI 整理中…"
            : phase === "confirm"
            ? "确认"
            : phase === "failed"
            ? "解析失败"
            : "空闲"}
        </span>
      </div>

      {phase === "input" && (
        <div className="panel-body">
          <textarea
            className="text-input"
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            placeholder="例:张浩没开麦,点名两次才回应…"
          />
          <div className="input-foot">
            <button
              className="btn btn-primary"
              disabled={!transcript.trim()}
              onClick={() => runParse(transcript.trim(), pendingSourceRef.current)}
            >
              整理
            </button>
            {/* 输入态(含语音转写复核)也能直接关闭——此时还没「整理」、
                没落库,关闭即丢弃当前文本收起面板。 */}
            <button className="btn btn-quiet" onClick={async () => { resetToInput(); await closePanel(); }}>
              关闭
            </button>
          </div>
        </div>
      )}

      {phase === "processing" && (
        <>
          <div className="panel-body">
            <div className="steps">
              <span>转写</span>
              <span>→</span>
              <b>AI 整理</b>
              <span>→</span>
              <span>确认</span>
            </div>
            {/* 处理中文本只读展示(不再给可编辑框——此刻改字对已发出的
                解析不生效,徒增困惑;要改在解析前的输入态改)。 */}
            <div className="raw-quote">
              <b>原文</b>
              {transcript}
            </div>
          </div>
          <div className="panel-foot">
            {/* 处理中可取消/关闭。原文已「先落库」进「待整理」,关掉不丢。 */}
            <button className="btn btn-quiet" onClick={cancelProcessing}>
              取消
            </button>
          </div>
        </>
      )}

      {phase === "failed" && (
        <>
          <div className="panel-body">
            <div className="raw-quote">
              <b>原文</b>
              {transcript}
            </div>
            <div className="q">解析失败,原文已存入「待整理」,可重试。</div>
          </div>
          <div className="panel-foot">
            <button className="btn btn-primary" onClick={() => runParse(transcript, sourceRef.current)}>
              重新解析
            </button>
            <button className="btn btn-quiet" onClick={dismissFailure}>
              关闭
            </button>
          </div>
        </>
      )}

      {phase === "confirm" && session && (
        <>
          <div className="panel-body">
            <div className="raw-quote">
              <b>原文</b>
              {session.raw_text}
            </div>
            {noClass && (
              <div className="q">
                未选班级,以下人物将进入候选。可{" "}
                <button className="link" onClick={newClassInline}>
                  + 新建班级
                </button>{" "}
                后自动匹配。
              </div>
            )}
            <ConfirmCards
              cards={cards}
              resolutions={resolutions}
              classStudents={classStudents}
              onEditCard={editCard}
              onResolve={resolve}
              portalContainer={panelCardEl}
            />
          </div>
          <div className="panel-foot">
            <button className="btn btn-primary" onClick={save}>
              确认保存
            </button>
            <button className="btn btn-quiet" onClick={reparse}>
              重新解析
            </button>
            <button className="btn btn-text" onClick={park}>
              存待整理
            </button>
            <button className="btn btn-text" onClick={cancel}>
              取消
            </button>
          </div>
        </>
      )}

      {/* 必须渲染在 .panel-card 内部(它是 DOM 后代,而非 portal/同级兄弟)——
          面板原生窗口透明无边框,.panel-card 靠 -webkit-mask-image 把自身
          背景 + 全部(含合成)子层裁进圆角,四角以外真透明。挂在这里面才能
          借到那份可靠裁切,否则遮罩会以方形边界画出来,盖住本该透明的
          四个圆角(见 panel.css 顶部长注释、InputModal.tsx 顶部注释)。 */}
      {showNewClass && (
        <InputModal
          title="新建班级名称"
          placeholder="新建班级名称"
          onSubmit={submitNewClass}
          onClose={() => setShowNewClass(false)}
        />
      )}
      {showRenameClass && currentClass && (
        <InputModal
          title="修改班级名称"
          placeholder="班级名称"
          initialValue={currentClass.name}
          onSubmit={submitRenameClass}
          onClose={() => setShowRenameClass(false)}
        />
      )}
    </div>
  );
}

function toParsedEvent(c: EventCard): ParsedEvent {
  return {
    person_ref: c.person_ref,
    summary: c.summary,
    tags: c.tags,
    severity: c.severity,
    sentiment: c.sentiment,
    occurred_at: c.occurred_at,
    todo: c.todo,
  };
}
