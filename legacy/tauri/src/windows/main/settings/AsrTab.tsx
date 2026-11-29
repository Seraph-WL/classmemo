import { useEffect, useRef, useState, type ReactNode } from "react";
import { cmd, onEvent } from "../../../lib/ipc";
import type {
  AppConfig,
  AsrCommon,
  DoubaoKeyStatusDto,
  DoubaoParams,
  FunasrParams,
  ModelProgress,
  ModelStatusDto,
  PunctModelStatusDto,
  Qwen3Params,
  SenseVoiceParams,
  VadModelStatusDto,
  ZipformerParams,
} from "../../../lib/ipc";
import { CAP_LABELS, CAPS } from "../../../lib/engineCaps";
import { shouldApplyPrefilledSecret, shouldPersistSecretOnAutoSave } from "../../../lib/secretPrefill";
import Select from "../../../components/Select";

// 密钥 kind 标识(密钥回显):必须与 Rust `config::SECRET_DOUBAO_TOKEN`/
// `SECRET_DOUBAO_API_KEY` 逐字一致——`reveal_secret` 命令按这两个字面值做
// 白名单比对,定位到 config.json 里对应的密钥字段;拼错/改动任一侧都会导致
// 预填取回失败。
const SECRET_KIND_DOUBAO_TOKEN = "doubao_token";
const SECRET_KIND_DOUBAO_API_KEY = "doubao_api_key";

// 与 Rust 侧默认值(config.rs / asr::doubao / asr::local)保持一致——「恢复默认」
// 按钮把对应分区重置为这些值(仍会立即持久化)。
const DEFAULT_DOUBAO_URL = "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async";
const DEFAULT_RESOURCE_ID = "volc.seedasr.sauc.duration";
const DEFAULT_MODEL_NAME = "bigmodel";
const DEFAULT_MODEL_VERSION = "400";

const DEFAULT_SENSE: SenseVoiceParams = { use_itn: true, language: "auto" };
const DEFAULT_ZIP: ZipformerParams = {
  max_active_paths: 16,
  modeling_unit: "cjkchar+bpe",
  enable_endpoint: true,
  rule1_min_trailing_silence: 2.4,
  rule2_min_trailing_silence: 0.8,
  rule3_min_utterance_length: 20,
};
const DEFAULT_FUNASR: FunasrParams = {
  system_prompt: "You are a helpful assistant.",
  user_prompt: "语音转写：",
  max_new_tokens: 512,
  temperature: 1e-6,
  top_p: 0.8,
  seed: 42,
  itn: true,
  language: "auto",
};
const DEFAULT_QWEN: Qwen3Params = {
  max_total_len: 512,
  max_new_tokens: 128,
  temperature: 1e-6,
  top_p: 0.8,
  seed: 42,
};

// 能力标记矩阵(顺序:流式输出/热词库/自动标点/数字格式化;值照抄 registry.json
// capabilities)。key = asr_engine 取值。
// 矩阵本体抽到 `lib/engineCaps.ts`,HotwordsTab 的
// "引擎不支持热词"提示条与这里的能力行共享同一份数据,不再各自维护。

// 本地模型优缺点 / 内存估算(照抄设计稿 LOCAL 文案)。key = kind。
const LOCAL_COPY: Record<string, { mem: string; pro: string; con: string }> = {
  sense_voice: {
    mem: "0.6 GB",
    pro: "中英日韩粤 5 语,CPU 上速度快,老电脑友好",
    con: "非流式,录音条按句上屏",
  },
  zipformer: {
    mem: "0.5 GB",
    pro: "原生流式逐字上屏,延迟最低,支持热词增强",
    con: "仅中英,准确率略低于 SenseVoice",
  },
  zipformer_zh: {
    mem: "0.5 GB",
    pro: "原生流式逐字上屏,延迟最低,纯中文识别精度更高,支持热词增强",
    con: "仅中文",
  },
  funasr_nano: {
    mem: "2 GB",
    pro: "中英日 + 多种方言,可识别歌词,准确率高",
    con: "体积大,旧电脑加载慢",
  },
  qwen3_asr: {
    mem: "2.5 GB",
    pro: "本地准确率最高,31 种语言 20 种中文方言",
    con: "CPU 推理偏慢,建议较新的电脑",
  },
};

const LOCAL_ORDER = ["sense_voice", "zipformer", "zipformer_zh", "funasr_nano", "qwen3_asr"];

// silero-vad 基础模型 id(镜像 Rust `models::SILERO_VAD_ID`)。同标点模型,
// 不进 `list_models` 的五模型清单,靠这个常量过滤 `model:download-*` 事件、
// 自行维护"下载中"这一临时态。
const VAD_MODEL_ID = "silero-vad";

// 标点恢复模型 id(镜像 Rust `models::PUNCT_MODEL_ID`)。同 silero-vad,该
// 模型不进 `list_models` 的五模型清单,靠这个常量过滤 `model:download-*`
// 事件、自行维护"下载中"这一临时态。
const PUNCT_MODEL_ID = "sherpa-onnx-punct-ct-transformer-zh-en-vocab272727-2024-04-12";

// rate/channel 由录音采集层固定为 16k/单声道(`recorder.rs`,ASR 模型要求),
// 永远不会开放编辑,用这个徽标标注为硬约束(区别于普通可编辑参数)。
const FIXED = <span className="chip plain">固定</span>;

function mb(bytes: number): number {
  return Math.round(bytes / (1024 * 1024));
}

// ── 小控件 ────────────────────────────────────────────────────────────────
function CapOn() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="10" fill="currentColor" />
      <path
        d="M8 12.4l2.6 2.6L16 9.6"
        stroke="var(--surface)"
        strokeWidth="2.6"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
function CapOff() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" />
      <path d="M8.5 12h7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
function CapsRow({ engine }: { engine: string }) {
  const caps = CAPS[engine] ?? [];
  return (
    <div className="caps">
      {caps.map((on, i) => (
        <span
          key={i}
          className={`cap${on ? "" : " off"}`}
          title={`${CAP_LABELS[i]}${on ? ":支持" : ":不支持"}`}
        >
          {on ? <CapOn /> : <CapOff />}
          {CAP_LABELS[i]}
        </span>
      ))}
    </div>
  );
}

function Chevron() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}
function EyeIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

// 密钥回显:进入页面时若 config.json 已存密钥,直接经守卫
// 命令 reveal_secret 取回真值预填进 type=password 输入框——用户看到的是"真实长度
// 的原生掩码点",小眼睛只负责 password↔text 切换,一次点击即明文。本地桌面
// 应用 + config.json(0600,仅当前用户可读),预填明文到受控输入是可接受的;
// 白名单守卫命令保证前端仍读不到白名单之外的任何字段。

function Sw({
  on,
  onToggle,
  label,
  disabled,
}: {
  on: boolean;
  onToggle: () => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={`sw${on ? " on" : ""}`}
      onClick={disabled ? undefined : onToggle}
      aria-pressed={on}
      aria-label={label}
      disabled={disabled}
    />
  );
}

function Seg({
  options,
  value,
  onChange,
  disabled,
}: {
  options: { v: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className={`seg${disabled ? " disabled" : ""}`}>
      {options.map((o) => (
        <button
          key={o.v}
          type="button"
          className={value === o.v ? "on" : ""}
          onClick={disabled ? undefined : () => onChange(o.v)}
          disabled={disabled}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Num({
  value,
  step,
  unit,
  min,
  max,
  disabled,
  onChange,
}: {
  value: number;
  step?: number;
  unit?: string;
  min?: number;
  max?: number;
  disabled?: boolean;
  onChange: (n: number) => void;
}) {
  return (
    <div className={`num-wrap${disabled ? " disabled" : ""}`}>
      <input
        type="number"
        value={value}
        step={step}
        min={min}
        max={max}
        disabled={disabled}
        onChange={(e) => {
          const n = e.target.value === "" ? 0 : Number(e.target.value);
          if (!Number.isNaN(n)) onChange(n);
        }}
      />
      {unit !== undefined && <span className="unit">{unit}</span>}
    </div>
  );
}

function TextIn({
  value,
  placeholder,
  width,
  onChange,
}: {
  value: string;
  placeholder?: string;
  width?: number;
  onChange: (v: string) => void;
}) {
  return (
    <input
      className="in mono"
      value={value}
      placeholder={placeholder}
      style={width ? { width } : undefined}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/** 一行参数(左标签 + 右控件)。`dim` 把整行按 `.eng.disabled` 同款 55%
 * 透明度呈现,用于不可编辑的只读项(如固定的采样率/声道);`badge` 传入
 * 一个状态标签,如 `<span className="chip plain">固定</span>`。 */
function Row({
  label,
  def,
  desc,
  badge,
  dim,
  children,
}: {
  label: string;
  def?: string;
  desc: string;
  badge?: ReactNode;
  dim?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`row${dim ? " row-dim" : ""}`}>
      <div className="rw-main">
        <div className="rw-lb">
          {label}
          {def && <span className="def">默认 {def}</span>}
          {badge}
        </div>
        <div className="rw-ds">{desc}</div>
      </div>
      {children}
    </div>
  );
}

function SubHead({ children }: { children: ReactNode }) {
  return <div className="p-sub">{children}</div>;
}

/** 折叠区块(高级参数 / 自定义字段 / 通用参数)。
 *
 * 折叠双向可开合:顶部开关本身一直是双向的,但 22 项长区块展开后
 * 开关会滚出视野,区块底部没有任何收起入口(且紧邻的下一条折叠行长得
 * 一模一样,误点只会再展开别的区块)——体感即"收不起来"。修法:展开体
 * 底部固定加一条「收起」,并在收起后把折叠头带回视野(block:"nearest"),
 * 避免内容高度骤减后用户迷失滚动位置。
 *
 * 豆包卡"高级参数"这一处的底部「收起」按钮现已冗余——
 * 整张豆包卡本身已经能整体收起(点卡头),不再需要卡内再摆一个独立的收起
 * 入口;`hideClose` 仅用于这一处调用,其余用法(自定义字段/通用参数/
 * 本地模型高级参数)不受影响,继续保留各自的二级收起按钮。 */
function Collapse({
  title,
  badge,
  open,
  onToggle,
  hideClose,
  children,
}: {
  title: string;
  badge: string;
  open: boolean;
  onToggle: () => void;
  hideClose?: boolean;
  children: ReactNode;
}) {
  const headRef = useRef<HTMLButtonElement>(null);
  const collapseFromBottom = () => {
    onToggle();
    requestAnimationFrame(() =>
      headRef.current?.scrollIntoView({ block: "nearest" }),
    );
  };
  return (
    <>
      <button
        ref={headRef}
        type="button"
        className={`adv-tg${open ? " open" : ""}`}
        onClick={onToggle}
      >
        {title}
        <span className="n">{badge}</span>
        <Chevron />
      </button>
      <div className={`adv-body${open ? " open" : ""}`}>
        {children}
        {!hideClose && (
          <button type="button" className="adv-close" onClick={collapseFromBottom}>
            收起
            <Chevron />
          </button>
        )}
      </div>
    </>
  );
}

/**
 * 语音识别设置页:pixel-copy 自设计原型。云端组(豆包卡:鉴权/连接 + 高级参数 22 项 + 自定义请求字段 +
 * 能力行;千问 disabled)+ 本地组(4 模型卡三态 + 逐模型参数)+ 通用参数组。
 *
 * 保存策略:
 * - 鉴权/连接(含密钥):字段失焦(onBlur)即自动保存(粘贴密钥
 *   后切 tab 不保存就丢失、悬浮球一直错误态的痛点),并在离开 tab / 关窗时
 *   经卸载兜底 flush 未落盘改动;不再提供显式「保存」按钮(
 *   点按钮前必先失焦,失焦本身已经自动保存,显式按钮只是多余的第二次保存,
 *   徒增"到底还要不要点"的困惑)。★铁律:密钥只在用户真正改动过(dirty)
 *   且非空时写(`shouldPersistSecretOnAutoSave`),绝不把小眼睛掩码占位/
 *   预填真值无意义地覆盖回真实密钥。
 * - 其余参数(豆包高级 22 / 自定义字段 / 逐模型 / 通用):改动即存,经
 *   `save_asr_params(section, …)` 防抖 350ms 落盘(引擎下次录音重读 config 生效)。
 * - 引擎单选:`set_asr_engine` 立即持久化 + 生效。
 */
export default function AsrTab() {
  const [loaded, setLoaded] = useState(false);
  const [engine, setEngine] = useState("doubao");

  // 豆包连接/鉴权(经 saveDoubaoConfig / 密钥命令,显式保存)。
  const [authMode, setAuthMode] = useState<"legacy" | "apikey">("legacy");
  const [appId, setAppId] = useState("");
  const [token, setToken] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);
  // 密钥回显:keyStatus 决定占位符文案(未存→首次填写提示;已存→"留空则
  // 保持"提示,通常被预填值盖住看不到);dirty 标记"用户本次是否改动过预填
  // 值"——未改动就不在保存时重写 config.json(避免无意义的密钥落盘写入)。
  const [keyStatus, setKeyStatus] = useState<DoubaoKeyStatusDto>({ has_token: false, has_api_key: false });
  const [tokenDirty, setTokenDirty] = useState(false);
  const [apiKeyDirty, setApiKeyDirty] = useState(false);
  // 竞态守卫:`tokenDirty`/`apiKeyDirty` 的实时镜像。
  // `prefillSecrets` 里 `await cmd.revealSecret(...)` 落地时要判断"这段等待
  // 期里用户是否已经开始输入",必须读实时值——直接读 state 会因为闭包捕获
  // 的是发起预填那一刻的旧值而永远判断成"未弄脏",起不到守卫作用。见
  // `lib/secretPrefill.ts` 顶部文档注释。
  const tokenDirtyRef = useRef(false);
  const apiKeyDirtyRef = useRef(false);
  const [doubaoUrl, setDoubaoUrl] = useState(DEFAULT_DOUBAO_URL);
  const [resourceId, setResourceId] = useState(DEFAULT_RESOURCE_ID);
  const [modelName, setModelName] = useState(DEFAULT_MODEL_NAME);
  const [modelVersion, setModelVersion] = useState(DEFAULT_MODEL_VERSION);
  const [connErr, setConnErr] = useState("");
  // 自动保存:非密钥连接字段的"上次落盘快照",用于失焦时判断是否真有
  // 改动(避免只是路过某个框、值没变也弹"已自动保存")。密钥维度另由
  // tokenDirty/apiKeyDirty 判定。
  const savedConnRef = useRef({
    appId: "",
    doubaoUrl: DEFAULT_DOUBAO_URL,
    resourceId: DEFAULT_RESOURCE_ID,
    modelName: DEFAULT_MODEL_NAME,
    modelVersion: DEFAULT_MODEL_VERSION,
    authMode: "legacy" as "legacy" | "apikey",
  });
  // "已自动保存 ✓" 的轻量瞬时提示(消除"到底存没存"的不确定)。
  const [connAutoSaved, setConnAutoSaved] = useState(false);
  const autoSavedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 逐模型 / 通用参数(即时保存)。
  const [doubao, setDoubao] = useState<DoubaoParams | null>(null);
  const [custom, setCustom] = useState<[string, string][]>([]);
  const [sense, setSense] = useState<SenseVoiceParams>(DEFAULT_SENSE);
  const [zip, setZip] = useState<ZipformerParams>(DEFAULT_ZIP);
  const [funasr, setFunasr] = useState<FunasrParams>(DEFAULT_FUNASR);
  const [qwen, setQwen] = useState<Qwen3Params>(DEFAULT_QWEN);
  const [common, setCommon] = useState<AsrCommon | null>(null);

  // 本地模型状态(含下载进度)。
  const [models, setModels] = useState<ModelStatusDto[]>([]);

  // 基础模型:VAD(silero-vad,断句组件)状态,同标点模型——不追踪服务端
  // "下载中"态,靠 model:download-* 事件自行维护;随主模型按需自动下载,
  // 也可在卡片上手动下载/删除。
  const [vad, setVad] = useState<VadModelStatusDto | null>(null);
  const [vadDownloading, setVadDownloading] = useState(false);
  const [vadProgress, setVadProgress] = useState<{ received: number; total?: number }>({ received: 0 });
  // silero-vad 下载失败:卡片内展示失败提示 + 重试按钮(离线引擎退化为整段
  // 解码,不影响主模型正常使用)。
  const [vadFailed, setVadFailed] = useState(false);

  // 基础模型:标点恢复模型状态(同 silero-vad,不追踪服务端"下载中"态,靠
  // model:download-* 事件自行维护;随无标点模型自动下载,是否生效由「标点符号」开关控制)。
  const [punct, setPunct] = useState<PunctModelStatusDto | null>(null);
  const [punctDownloading, setPunctDownloading] = useState(false);
  const [punctProgress, setPunctProgress] = useState<{ received: number; total?: number }>({ received: 0 });
  const [punctError, setPunctError] = useState("");

  // 折叠开关。
  // 云端卡整卡默认收起,点卡头右侧箭头展开——与本地模型
  // 卡一样(卡头=选引擎,独立按钮=开合参数,互不牵连),展开态只是会话内
  // UI 状态,不写入 config,刷新/重进页面都会回到收起。
  const [doubaoOpen, setDoubaoOpen] = useState(false);
  const [advOpen, setAdvOpen] = useState(false);
  const [kvOpen, setKvOpen] = useState(false);
  const [commonOpen, setCommonOpen] = useState(false);
  const [paramsOpen, setParamsOpen] = useState<Record<string, boolean>>({});
  const [advPerModel, setAdvPerModel] = useState<Record<string, boolean>>({});

  const [toast, setToast] = useState("");
  const saveTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  function flash(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast(""), 1600);
  }

  // 防抖持久化某分区(避免逐键写盘)。
  function persist(section: string, value: unknown) {
    clearTimeout(saveTimers.current[section]);
    saveTimers.current[section] = setTimeout(() => {
      cmd
        .saveAsrParams(section, value)
        .then(() => flash("已保存"))
        .catch((e) => flash(`保存失败:${String(e)}`));
    }, 350);
  }

  async function refreshModels() {
    try {
      setModels(await cmd.listModels());
    } catch {
      /* 忽略:列表失败时保留上次快照 */
    }
  }

  async function refreshVad() {
    try {
      setVad(await cmd.getVadModelStatus());
    } catch {
      /* 忽略:查询失败时保留上次快照 */
    }
  }

  async function refreshPunct() {
    try {
      setPunct(await cmd.getPunctModelStatus());
    } catch {
      /* 忽略:查询失败时保留上次快照 */
    }
  }

  /** 密钥预填:查询豆包两个密钥槽的保存状态,已存的经守卫命令取回真值填进
   * 输入框(type=password → 原生真实长度掩码点),并清 dirty 标记。进入页面
   * 和保存成功后各跑一次(保存后重跑可覆盖"用户清空后保存=保持已存"的场景:
   * 输入框重新回显 config.json 里仍然保存着的值)。
   *
   * 竞态守卫:`revealSecret` 落地前用
   * `shouldApplyPrefilledSecret` 核对期间用户是否已经开始输入——已经弄脏就
   * 跳过套用,保留用户当前输入和 dirty 状态不变,不做"取到旧值就覆盖"。 */
  async function prefillSecrets() {
    try {
      const ks = await cmd.getDoubaoKeyStatus();
      setKeyStatus(ks);
      if (ks.has_token) {
        const revealed = await cmd.revealSecret(SECRET_KIND_DOUBAO_TOKEN);
        if (shouldApplyPrefilledSecret(tokenDirtyRef.current)) {
          setToken(revealed);
          setTokenDirty(false);
        }
      }
      if (ks.has_api_key) {
        const revealed = await cmd.revealSecret(SECRET_KIND_DOUBAO_API_KEY);
        if (shouldApplyPrefilledSecret(apiKeyDirtyRef.current)) {
          setApiKey(revealed);
          setApiKeyDirty(false);
        }
      }
    } catch {
      /* 状态查询或取回失败:按"未保存"兜底展示空输入框,不阻断页面加载 */
    }
  }

  useEffect(() => {
    cmd.getConfig().then((c: AppConfig) => {
      setEngine(c.asr_engine);
      setAppId(c.doubao_app_id);
      setAuthMode(c.doubao_auth_mode === "apikey" ? "apikey" : "legacy");
      setDoubaoUrl(c.doubao_url);
      setResourceId(c.doubao_resource_id);
      setModelName(c.doubao_model_name);
      setModelVersion(c.doubao_model_version);
      // 记录连接字段落盘快照,后续失焦据此判断"是否真的改动过"。
      savedConnRef.current = {
        appId: c.doubao_app_id,
        doubaoUrl: c.doubao_url,
        resourceId: c.doubao_resource_id,
        modelName: c.doubao_model_name,
        modelVersion: c.doubao_model_version,
        authMode: c.doubao_auth_mode === "apikey" ? "apikey" : "legacy",
      };
      setDoubao(c.doubao_params);
      setCustom(c.doubao_custom_fields ?? []);
      setSense(c.sense_voice_params);
      setZip(c.zipformer_params);
      setFunasr(c.funasr_params);
      setQwen(c.qwen3_params);
      setCommon(c.asr_common);
      setLoaded(true);
    });
    prefillSecrets();
    refreshModels();
    refreshVad();
    refreshPunct();

    const unsubs: Promise<() => void>[] = [];
    unsubs.push(
      onEvent<ModelProgress>("model:download-progress", (p) => {
        if (p.model_id === VAD_MODEL_ID) {
          setVadDownloading(true);
          setVadFailed(false);
          setVadProgress({ received: p.received, total: p.total ?? undefined });
          return;
        }
        if (p.model_id === PUNCT_MODEL_ID) {
          setPunctDownloading(true);
          setPunctError("");
          setPunctProgress({ received: p.received, total: p.total ?? undefined });
          return;
        }
        setModels((prev) =>
          prev.map((m) =>
            m.id === p.model_id
              ? { ...m, state: "downloading", received: p.received, total: p.total ?? undefined }
              : m,
          ),
        );
      }),
    );
    unsubs.push(
      onEvent<{ model_id: string }>("model:download-done", (p) => {
        if (p.model_id === VAD_MODEL_ID) {
          setVadDownloading(false);
          setVadFailed(false);
          refreshVad();
          flash("VAD 断句组件下载完成,自动生效");
          return;
        }
        if (p.model_id === PUNCT_MODEL_ID) {
          setPunctDownloading(false);
          refreshPunct();
          flash("标点恢复模型下载完成,自动生效");
          return;
        }
        refreshModels();
        flash("下载完成,点左侧圆点即可启用");
      }),
    );
    unsubs.push(
      onEvent<{ model_id: string; message: string }>("model:download-error", (p) => {
        if (p.model_id === VAD_MODEL_ID) {
          setVadDownloading(false);
          setVadFailed(true);
          return;
        }
        if (p.model_id === PUNCT_MODEL_ID) {
          setPunctDownloading(false);
          setPunctError(p.message);
          flash(`标点恢复模型下载失败:${p.message}`);
          return;
        }
        refreshModels();
        flash(`下载失败:${p.message}`);
      }),
    );
    return () => {
      unsubs.forEach((u) => u.then((fn) => fn()).catch(() => {}));
    };
  }, []);

  // ── 分区更新助手(改本地 state + 防抖落盘) ──
  function patchDoubao(patch: Partial<DoubaoParams>) {
    setDoubao((prev) => {
      const next = { ...(prev as DoubaoParams), ...patch };
      persist("doubao", next);
      return next;
    });
  }
  function updateCustom(next: [string, string][]) {
    setCustom(next);
    persist("doubao_custom", next);
  }
  function patchSense(patch: Partial<SenseVoiceParams>) {
    setSense((prev) => {
      const next = { ...prev, ...patch };
      persist("sense_voice", next);
      return next;
    });
  }
  function patchZip(patch: Partial<ZipformerParams>) {
    setZip((prev) => {
      const next = { ...prev, ...patch };
      persist("zipformer", next);
      return next;
    });
  }
  function patchFunasr(patch: Partial<FunasrParams>) {
    setFunasr((prev) => {
      const next = { ...prev, ...patch };
      persist("funasr", next);
      return next;
    });
  }
  function patchQwen(patch: Partial<Qwen3Params>) {
    setQwen((prev) => {
      const next = { ...prev, ...patch };
      persist("qwen3", next);
      return next;
    });
  }
  function patchCommon(patch: Partial<AsrCommon>) {
    setCommon((prev) => {
      const next = { ...(prev as AsrCommon), ...patch };
      persist("common", next);
      return next;
    });
  }

  async function selectEngine(target: string, enabled: boolean) {
    if (!enabled) {
      flash("先下载该模型,下载完成后才能启用");
      return;
    }
    if (target === engine) return;
    setEngine(target);
    try {
      await cmd.setAsrEngine(target);
      flash("识别引擎已切换");
    } catch (e) {
      flash(`切换失败:${String(e)}`);
      refreshModels();
    }
  }

  function restoreConnDefaults() {
    setDoubaoUrl(DEFAULT_DOUBAO_URL);
    setResourceId(DEFAULT_RESOURCE_ID);
    setModelName(DEFAULT_MODEL_NAME);
    setModelVersion(DEFAULT_MODEL_VERSION);
  }

  /** 连接分区的实际写盘(显式保存与失焦自动保存共用)。
   *
   * ★铁律:密钥只在 `shouldPersistSecretOnAutoSave(dirty, value)` 为真
   * 时写——用户本次真改动过且非空才重写 config.json;预填值/掩码占位原样
   * 未动(dirty=false)绝不覆盖真实密钥,清空(全空白)也跳过(清空=保持
   * 已存,沿用一贯语义)。写完刷新连接字段落盘快照。 */
  async function writeConnection() {
    await cmd.saveDoubaoConfig({
      doubao_app_id: appId,
      doubao_url: doubaoUrl,
      doubao_resource_id: resourceId,
      doubao_model_name: modelName,
      doubao_model_version: modelVersion,
      doubao_auth_mode: authMode,
    });
    if (authMode === "legacy") {
      if (shouldPersistSecretOnAutoSave(tokenDirty, token)) await cmd.setDoubaoCredentials(appId, token);
    } else if (shouldPersistSecretOnAutoSave(apiKeyDirty, apiKey)) {
      await cmd.setDoubaoApiKey(apiKey);
    }
    savedConnRef.current = { appId, doubaoUrl, resourceId, modelName, modelVersion, authMode };
  }

  /** 连接分区是否有未落盘改动:非密钥字段偏离快照,或有真正改动过且非空的
   * 密钥待写。用于失焦/卸载兜底时判断该不该触发一次自动保存(不脏就静默
   * 跳过,不弹提示、不做无意义写盘)。 */
  function connectionDirty(): boolean {
    const s = savedConnRef.current;
    const nonSecretChanged =
      s.appId !== appId ||
      s.doubaoUrl !== doubaoUrl ||
      s.resourceId !== resourceId ||
      s.modelName !== modelName ||
      s.modelVersion !== modelVersion ||
      s.authMode !== authMode;
    const secretPending =
      authMode === "legacy"
        ? shouldPersistSecretOnAutoSave(tokenDirty, token)
        : shouldPersistSecretOnAutoSave(apiKeyDirty, apiKey);
    return nonSecretChanged || secretPending;
  }

  function flashConnAutoSaved() {
    setConnAutoSaved(true);
    if (autoSavedTimer.current) clearTimeout(autoSavedTimer.current);
    autoSavedTimer.current = setTimeout(() => setConnAutoSaved(false), 1800);
  }

  /** 失焦 / 离开 tab / 关窗兜底:把未落盘的连接改动自动保存。失败时内联红字
   * 报错且**保留用户已输入值**(不清空/不回滚,persist_with_revert 已保证
   * 后端盘/内存一致)。 */
  async function autoSaveConnection() {
    if (!connectionDirty()) return;
    setConnErr("");
    try {
      const savingToken = authMode === "legacy" && shouldPersistSecretOnAutoSave(tokenDirty, token);
      const savingApiKey = authMode === "apikey" && shouldPersistSecretOnAutoSave(apiKeyDirty, apiKey);
      await writeConnection();
      // 已写入的密钥清 dirty,避免下次失焦重复写同一值;输入框保留当前值
      // (不强制重新掩码打断用户)。下次进页面 prefillSecrets 会自然回显。
      if (savingToken) {
        setTokenDirty(false);
        tokenDirtyRef.current = false;
      }
      if (savingApiKey) {
        setApiKeyDirty(false);
        apiKeyDirtyRef.current = false;
      }
      if (savingToken || savingApiKey) {
        setKeyStatus((k) => ({
          has_token: k.has_token || savingToken,
          has_api_key: k.has_api_key || savingApiKey,
        }));
      }
      flashConnAutoSaved();
    } catch (e) {
      setConnErr(`自动保存失败:${String(e)}`);
    }
  }

  // 卸载兜底:点 tab 通常已触发输入框 onBlur;但为覆盖"未经 blur 直接
  // 卸载 / 关窗"的路径,卸载前再兜底 flush 一次未落盘改动。flushRef 每次渲染
  // 刷新以让 cleanup 读到最新闭包(而非挂载时的初值)。
  const connFlushRef = useRef(() => {});
  connFlushRef.current = () => {
    if (connectionDirty()) void autoSaveConnection();
  };
  useEffect(() => () => connFlushRef.current(), []);

  async function download(id: string) {
    setModels((prev) =>
      prev.map((m) => (m.id === id ? { ...m, state: "downloading", received: 0 } : m)),
    );
    try {
      await cmd.downloadModel(id);
    } catch (e) {
      flash(`下载失败:${String(e)}`);
      refreshModels();
    }
  }
  async function cancel(id: string) {
    try {
      await cmd.cancelDownload(id);
    } catch {
      /* ignore */
    }
    flash("已取消下载");
    refreshModels();
  }
  // 同 `retry_vad_download` 命令:发起 VAD 下载,不依赖任何主模型状态——既是
  // 卡片"未下载"态的手动下载按钮,也是下载失败提示的重试按钮(同一入口)。
  async function downloadVad() {
    setVadFailed(false);
    setVadDownloading(true);
    setVadProgress({ received: 0 });
    try {
      await cmd.retryVadDownload();
    } catch (e) {
      setVadDownloading(false);
      setVadFailed(true);
      flash(`下载失败:${String(e)}`);
    }
  }
  async function removeVad() {
    try {
      await cmd.deleteVadModel();
      flash("VAD 断句组件已删除");
    } catch (e) {
      flash(`删除失败:${String(e)}`);
    }
    refreshVad();
  }
  async function downloadPunct() {
    setPunctDownloading(true);
    setPunctError("");
    setPunctProgress({ received: 0 });
    try {
      await cmd.downloadPunctModel();
    } catch (e) {
      setPunctDownloading(false);
      setPunctError(String(e));
      flash(`下载失败:${String(e)}`);
    }
  }
  async function removePunct() {
    try {
      await cmd.deletePunctModel();
      flash("标点恢复模型已删除");
    } catch (e) {
      flash(`删除失败:${String(e)}`);
    }
    refreshPunct();
  }
  async function remove(id: string, kind: string) {
    try {
      // 删除的正是当前启用的本地引擎 → 先切回豆包(后端会拒绝删除在用引擎)。
      if (engine === kind) {
        setEngine("doubao");
        await cmd.setAsrEngine("doubao");
      }
      await cmd.deleteModel(id);
      flash(engine === kind ? "模型已删除,已切回豆包 ASR" : "模型文件已删除");
    } catch (e) {
      flash(`删除失败:${String(e)}`);
    }
    refreshModels();
  }

  if (!loaded || !doubao || !common) {
    return <div style={{ padding: 8, color: "var(--ink-3)", fontSize: 13 }}>加载中…</div>;
  }

  const vadPct =
    vadDownloading && vadProgress.total
      ? Math.min(100, Math.round((vadProgress.received / vadProgress.total) * 100))
      : 0;
  const punctPct =
    punctDownloading && punctProgress.total
      ? Math.min(100, Math.round((punctProgress.received / punctProgress.total) * 100))
      : 0;

  return (
    <div>
      <p style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.8, marginBottom: 4 }}>
        选择把老师的话变成文字的引擎。云端更准更快但音频会发送至服务商;本地完全离线,音频不出本机。
      </p>

      <div className="sec-label" style={{ marginTop: 14 }}>
        云端识别 · 音频发送至服务商
      </div>

      {/* ── 豆包卡(整卡默认收起,箭头展开,对齐本地模型卡的卡片交互;
          与 LocalCard 同款解耦:卡头点击 = 只选中引擎(持久化的引擎切换,
          绝不能被"只想看看参数"的点击顺带触发——本地引擎用户点开看配置
          不该被静默切到云端),展开/收起由卡头右侧箭头独立承担,
          stopPropagation 隔离,双向可控) ── */}
      <div className={`eng${engine === "doubao" ? " sel" : ""}`} id="engDoubao">
        <div className="eng-head" onClick={() => selectEngine("doubao", true)}>
          <div className="radio" />
          <div className="eng-main">
            <div className="eng-t">
              豆包 ASR <span className="chip tag">推荐</span>
              <span className="chip plain">火山引擎 · 流式大模型</span>
            </div>
            <div className="eng-d">
              优:中文口语最准,原生流式逐字上屏,支持热词 · 缺:需网络,音频出本机
            </div>
            <CapsRow engine="doubao" />
          </div>
          <div className="eng-side">
            <button
              type="button"
              className={`eng-chevron${doubaoOpen ? " open" : ""}`}
              title={doubaoOpen ? "收起配置" : "展开配置"}
              aria-expanded={doubaoOpen}
              aria-label={doubaoOpen ? "收起豆包配置" : "展开豆包配置"}
              /* 按钮样式就地重置 + 舒适命中区(参照 .adv-tg 的 11px 内边距量
                 级;负外边距抵消占位,卡头高度不变)。仅此一处用到,不值得
                 为它加 CSS 类——本轮提交范围也限定在本文件。 */
              style={{
                border: 0,
                background: "none",
                cursor: "pointer",
                padding: "10px 12px",
                margin: "-10px -12px",
              }}
              onClick={(e) => {
                e.stopPropagation();
                setDoubaoOpen((o) => !o);
              }}
            >
              <Chevron />
            </button>
          </div>
        </div>

        <div className={`eng-body${doubaoOpen ? " open" : ""}`} onClick={(e) => e.stopPropagation()}>
          {/* 鉴权 */}
          <div className="cfg-h">
            鉴权
            <span className="cfg-act">
              <a
                className="link"
                href="https://console.volcengine.com/speech/app"
                target="_blank"
                rel="noreferrer"
              >
                如何获取凭据?
              </a>
            </span>
          </div>
          <div className="cfg-card">
            <div className="row" style={{ padding: "12px 14px" }}>
              <div className="rw-main">
                <div className="rw-lb">鉴权方式</div>
                <div className="rw-ds">新用户推荐 API Key;旧控制台应用使用 App ID + Access Token</div>
              </div>
              <Seg
                options={[
                  { v: "legacy", label: "App ID + Token" },
                  { v: "apikey", label: "API Key" },
                ]}
                value={authMode}
                onChange={(v) => setAuthMode(v as "legacy" | "apikey")}
              />
            </div>
            {authMode === "legacy" ? (
              <div className="frm" style={{ borderTop: "1px solid var(--line-2)" }}>
                <label>App ID</label>
                <input
                  className="in mono"
                  placeholder="输入 App ID"
                  value={appId}
                  onChange={(e) => setAppId(e.target.value)}
                  onBlur={autoSaveConnection}
                />
                <label>Access Token</label>
                <div className="pw-wrap">
                  <input
                    className="in mono"
                    type={showToken ? "text" : "password"}
                    placeholder={keyStatus.has_token ? "留空则保持已保存的 Token" : "输入 Access Token"}
                    value={token}
                    onChange={(e) => {
                      tokenDirtyRef.current = true;
                      setTokenDirty(true);
                      setToken(e.target.value);
                    }}
                    onBlur={autoSaveConnection}
                  />
                  <button
                    type="button"
                    className="pw-eye"
                    onClick={() => setShowToken((s) => !s)}
                    title="显示/隐藏"
                  >
                    <EyeIcon />
                  </button>
                </div>
              </div>
            ) : (
              <div className="frm" style={{ borderTop: "1px solid var(--line-2)" }}>
                <label>API Key</label>
                <div className="pw-wrap">
                  <input
                    className="in mono"
                    type={showApiKey ? "text" : "password"}
                    placeholder={keyStatus.has_api_key ? "留空则保持已保存的 API Key" : "输入 API Key"}
                    value={apiKey}
                    onChange={(e) => {
                      apiKeyDirtyRef.current = true;
                      setApiKeyDirty(true);
                      setApiKey(e.target.value);
                    }}
                    onBlur={autoSaveConnection}
                  />
                  <button
                    type="button"
                    className="pw-eye"
                    onClick={() => setShowApiKey((s) => !s)}
                    title="显示/隐藏"
                  >
                    <EyeIcon />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 连接 */}
          <div className="cfg-h">
            连接
            <span className="cfg-act">
              <button type="button" className="mini-btn" onClick={restoreConnDefaults}>
                恢复默认
              </button>
            </span>
          </div>
          <div className="cfg-card">
            <div className="frm">
              <label>WebSocket 地址</label>
              <input
                className="in mono"
                value={doubaoUrl}
                onChange={(e) => setDoubaoUrl(e.target.value)}
                onBlur={autoSaveConnection}
              />
              <label>Resource ID</label>
              <input
                className="in mono"
                value={resourceId}
                onChange={(e) => setResourceId(e.target.value)}
                onBlur={autoSaveConnection}
              />
              <label>模型名称</label>
              <input
                className="in mono"
                value={modelName}
                onChange={(e) => setModelName(e.target.value)}
                onBlur={autoSaveConnection}
              />
              <label>模型版本</label>
              <input
                className="in mono"
                value={modelVersion}
                style={{ maxWidth: 120 }}
                onChange={(e) => setModelVersion(e.target.value)}
                onBlur={autoSaveConnection}
              />
            </div>
            {(connAutoSaved || connErr) && (
              <div className="row" style={{ borderTop: "1px solid var(--line-2)", gap: 12 }}>
                {connAutoSaved && (
                  <span style={{ fontSize: 12.5, color: "var(--teal)" }}>已自动保存 ✓</span>
                )}
                {connErr && <span style={{ fontSize: 12.5, color: "var(--red)" }}>{connErr}</span>}
              </div>
            )}
          </div>

          {/* 识别参数(高级 22 项,折叠) */}
          <div className="cfg-h">
            识别参数
            <span className="cfg-act">
              <span className="def">默认即最佳,一般无需改动</span>
            </span>
          </div>
          <div className="cfg-card">
            <Collapse
              title="高级参数"
              badge="22 项"
              open={advOpen}
              onToggle={() => setAdvOpen((o) => !o)}
              hideClose
            >
              <SubHead>文本处理</SubHead>
              <Row label="数字格式化" def="开" desc="把「一百二十三」写成 123,日期、电话同理(ITN)">
                <Sw label="数字格式化" on={doubao.enable_itn} onToggle={() => patchDoubao({ enable_itn: !doubao.enable_itn })} />
              </Row>
              <Row label="自动标点" def="开" desc="识别结果自动添加逗号、句号等标点">
                <Sw label="自动标点" on={doubao.enable_punc} onToggle={() => patchDoubao({ enable_punc: !doubao.enable_punc })} />
              </Row>
              <Row label="语义顺滑" def="开" desc="去掉「嗯、啊、那个」等口头语,记录更干净(DDC)">
                <Sw label="语义顺滑" on={doubao.enable_ddc} onToggle={() => patchDoubao({ enable_ddc: !doubao.enable_ddc })} />
              </Row>
              <Row label="繁体输出" def="不转换" desc="中文结果转换为繁体字形">
                <Select
                  style={{ width: "auto" }}
                  ariaLabel="繁体输出"
                  value={doubao.output_zh_variant}
                  onChange={(v) => patchDoubao({ output_zh_variant: v })}
                  options={[
                    { value: "off", label: "不转换" },
                    { value: "traditional", label: "繁体(大陆)" },
                    { value: "tw", label: "台湾正体" },
                    { value: "hk", label: "香港繁体" },
                  ]}
                />
              </Row>

              <SubHead>识别行为</SubHead>
              <Row label="二遍识别" def="开" desc="说完后整段复核一遍,更准,结束时稍有延迟">
                <Sw label="二遍识别" on={doubao.enable_nonstream} onToggle={() => patchDoubao({ enable_nonstream: !doubao.enable_nonstream })} />
              </Row>
              <Row label="显示分句" def="开" desc="返回分句与时间戳,录音条逐句上屏依赖此项">
                <Sw label="显示分句" on={doubao.show_utterances} onToggle={() => patchDoubao({ show_utterances: !doubao.show_utterances })} />
              </Row>
              <Row label="结果返回方式" def="全量" desc="全量:每次返回完整文本 · 增量:只返回新增片段">
                <Seg
                  options={[{ v: "full", label: "全量" }, { v: "single", label: "增量" }]}
                  value={doubao.result_type}
                  onChange={(v) => patchDoubao({ result_type: v })}
                />
              </Row>
              <Row label="语言" def="自动" desc="留空自动检测;可固定为 zh-CN、en-US 等">
                <TextIn value={doubao.language} placeholder="留空则自动检测" width={150} onChange={(v) => patchDoubao({ language: v })} />
              </Row>

              <SubHead>断句与判停</SubHead>
              <Row label="语义切句静音阈值" def="3000" desc="停顿超过该时长视为一句结束,越小分句越碎">
                <Num value={doubao.vad_segment_duration} step={100} unit="ms" onChange={(n) => patchDoubao({ vad_segment_duration: n })} />
              </Row>
              <Row label="强制判停时长" def="800" desc="静音超过该时长强制结束当前识别片段">
                <Num value={doubao.end_window_size} step={100} unit="ms" onChange={(n) => patchDoubao({ end_window_size: n })} />
              </Row>
              <Row label="最短强制判停" def="1000" desc="开口后至少说满该时长才允许强制判停,防误切">
                <Num value={doubao.force_to_speech_time} step={100} unit="ms" onChange={(n) => patchDoubao({ force_to_speech_time: n })} />
              </Row>

              <SubHead>首字加速</SubHead>
              <Row label="首字加速" def="开" desc="优先吐出开头文字,上屏更快,极少数情况开头会修正">
                <Sw label="首字加速" on={doubao.enable_accelerate_text} onToggle={() => patchDoubao({ enable_accelerate_text: !doubao.enable_accelerate_text })} />
              </Row>
              <Row label="首字加速率" def="10" desc="越大越激进,上屏更快但修正概率增加">
                <div className="range-wrap">
                  <input
                    type="range"
                    min={0}
                    max={20}
                    step={1}
                    value={doubao.accelerate_score}
                    onChange={(e) => patchDoubao({ accelerate_score: Number(e.target.value) })}
                  />
                  <span className="rv">{doubao.accelerate_score}</span>
                </div>
              </Row>

              <SubHead>模型与热词表</SubHead>
              <Row label="SSD 大模型版本" def="200" desc="200:大模型语义判停 · 100:标准判停">
                <Seg
                  options={[{ v: "200", label: "200 · 大模型" }, { v: "100", label: "100 · 标准" }]}
                  value={doubao.ssd_version}
                  onChange={(v) => patchDoubao({ ssd_version: v })}
                />
              </Row>
              <Row label="热词表 ID" desc="火山控制台创建的 boosting 词表,与本地热词库叠加生效">
                <TextIn value={doubao.corpus_boosting_table_id} placeholder="输入热词表 ID" width={170} onChange={(v) => patchDoubao({ corpus_boosting_table_id: v })} />
              </Row>
              <Row label="替换词表 ID" desc="识别后按词表强制替换(correct 词表)">
                <TextIn value={doubao.corpus_correct_table_id} placeholder="输入替换词表 ID" width={170} onChange={(v) => patchDoubao({ corpus_correct_table_id: v })} />
              </Row>

              <SubHead>音频与协议 · 一般无需改动</SubHead>
              <Row label="音频格式" def="pcm" desc="上行音频编码格式">
                <TextIn value={doubao.format} width={100} onChange={(v) => patchDoubao({ format: v })} />
              </Row>
              <Row label="音频采样" def="16000" desc="采样率,需与采集端一致">
                <Num value={doubao.rate} step={8000} unit="Hz" onChange={(n) => patchDoubao({ rate: n })} />
              </Row>
              <Row label="采样位数" def="16" desc="位深">
                <Num value={doubao.bits} unit="bit" onChange={(n) => patchDoubao({ bits: n })} />
              </Row>
              <Row label="声道" def="1" desc="1 = 单声道">
                <Num value={doubao.channel} unit="ch" onChange={(n) => patchDoubao({ channel: n })} />
              </Row>
              <Row label="操作类型" def="submit" desc="协议操作字段">
                <TextIn value={doubao.operation} width={100} onChange={(v) => patchDoubao({ operation: v })} />
              </Row>
              <Row label="请求序号" def="0" desc="协议 sequence 字段">
                <Num value={doubao.sequence} unit="" onChange={(n) => patchDoubao({ sequence: n })} />
              </Row>
            </Collapse>
          </div>

          {/* 自定义请求字段(KV) */}
          <div className="cfg-card" style={{ marginTop: 14 }}>
            <Collapse
              title="自定义请求字段"
              badge="原样合入请求"
              open={kvOpen}
              onToggle={() => setKvOpen((o) => !o)}
            >
              {custom.map((kv, i) => (
                <div className="kv-row" key={i}>
                  <input
                    className="in mono k"
                    value={kv[0]}
                    placeholder="字段名,如 enable_xxx"
                    onChange={(e) => {
                      const next = custom.map((c, j) => (j === i ? [e.target.value, c[1]] : c)) as [string, string][];
                      updateCustom(next);
                    }}
                  />
                  <input
                    className="in mono"
                    value={kv[1]}
                    placeholder="值(JSON 字面量)"
                    onChange={(e) => {
                      const next = custom.map((c, j) => (j === i ? [c[0], e.target.value] : c)) as [string, string][];
                      updateCustom(next);
                    }}
                  />
                  <button
                    type="button"
                    className="kv-del"
                    title="删除"
                    onClick={() => updateCustom(custom.filter((_, j) => j !== i))}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M18 6L6 18M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="kv-add"
                onClick={() => updateCustom([...custom, ["", ""]])}
              >
                ＋ 添加字段 —— 原样合入识别请求,用于官方新参数先行试用
              </button>
            </Collapse>
          </div>
        </div>
      </div>

      {/* ── 千问 disabled 占位卡 ── */}
      <div className="eng disabled">
        <div className="eng-head" onClick={() => flash("千问 ASR 即将支持,敬请期待")}>
          <div className="radio" />
          <div className="eng-main">
            <div className="eng-t">
              千问 ASR <span className="chip plain">阿里云百炼</span>
            </div>
            <div className="eng-d">优:中文效果好,流式,支持热词 · 缺:需阿里云 Key,音频出本机</div>
          </div>
          <div className="eng-side">
            <span className="chip todo">即将支持</span>
          </div>
        </div>
      </div>

      <div className="sec-label">本地识别 · 完全离线 · 按需下载,可随时删除</div>
      <p style={{ fontSize: 12, color: "var(--ink-3)", lineHeight: 1.8, margin: "0 0 10px" }}>
        首次下载某个本地模型时,会按它的能力自动附带下载所需的基础模型:离线模型(SenseVoice、FunASR、Qwen3)附带 VAD
        断句组件(约 2MB);没有内置标点的模型(SenseVoice、Zipformer、Zipformer 中文版)附带标点恢复模型(约
        20MB)。下载进度见下方「基础模型」卡片,随时可以单独删除。
      </p>
      {LOCAL_ORDER.map((kind) => {
        const m = models.find((x) => x.kind === kind);
        if (!m) return null;
        return (
          <LocalCard
            key={kind}
            model={m}
            selected={engine === kind}
            paramsOpen={!!paramsOpen[kind]}
            advOpen={!!advPerModel[kind]}
            onToggleParams={() => setParamsOpen((s) => ({ ...s, [kind]: !s[kind] }))}
            onToggleAdv={() => setAdvPerModel((s) => ({ ...s, [kind]: !s[kind] }))}
            onSelect={() => selectEngine(kind, m.state === "downloaded")}
            onDownload={() => download(m.id)}
            onCancel={() => cancel(m.id)}
            onDelete={() => remove(m.id, kind)}
            sense={sense}
            zip={zip}
            funasr={funasr}
            qwen={qwen}
            patchSense={patchSense}
            patchZip={patchZip}
            patchFunasr={patchFunasr}
            patchQwen={patchQwen}
            resetSense={() => { setSense(DEFAULT_SENSE); persist("sense_voice", DEFAULT_SENSE); }}
            resetZip={() => { setZip(DEFAULT_ZIP); persist("zipformer", DEFAULT_ZIP); }}
            resetFunasr={() => { setFunasr(DEFAULT_FUNASR); persist("funasr", DEFAULT_FUNASR); }}
            resetQwen={() => { setQwen(DEFAULT_QWEN); persist("qwen3", DEFAULT_QWEN); }}
          />
        );
      })}

      {/* ── 基础模型:VAD(断句组件)+ 标点恢复,分组展示在一起——二者都不进
          本地模型三态清单,没有「选中即启用某引擎」的语义,故都不含 .radio;
          随主模型按需自动下载(见上方说明),也可在卡片上手动下载/删除。 ── */}
      <div className="sec-label">基础模型 · 随主模型按需自动下载,可随时删除</div>

      {/* ── VAD(silero-vad)下载卡:下载后自动生效,无开关。 ── */}
      {vad && (
        <div className={`eng${vad.state === "downloaded" && !vadDownloading ? " downloaded" : ""}`}>
          <div className="eng-head" style={{ cursor: "default" }}>
            <div className="eng-main">
              <div className="eng-t">
                VAD 断句组件 <span className="chip plain">约 {mb(vad.size_bytes)} MB</span>
              </div>
              <div className="eng-d">
                离线模型(SenseVoice、FunASR、Qwen3)靠它切分语义段落;下载这些模型时自动附带下载。
              </div>
            </div>
            <div className="eng-side">
              {vadDownloading ? (
                <>
                  <div className="prog" style={{ width: 130 }}>
                    <i style={{ width: `${vadPct}%` }} />
                  </div>
                  <span className="dl-meta">{vadProgress.total ? `${vadPct}%` : "下载中…"}</span>
                </>
              ) : vad.state === "downloaded" ? (
                <>
                  <span className="pill ok">
                    <i />
                    已下载 (~{mb(vad.size_bytes)} MB)
                  </span>
                  <button type="button" className="mini-btn danger" onClick={removeVad}>
                    删除
                  </button>
                </>
              ) : (
                <>
                  <span className="dl-meta">未下载</span>
                  <button type="button" className="mini-btn" onClick={downloadVad}>
                    下载
                  </button>
                </>
              )}
            </div>
          </div>
          {vadFailed && (
            <div className="hint-card warn" style={{ margin: "0 16px 14px" }}>
              下载失败:本地识别将整段解码,不影响主模型正常使用
              <button type="button" className="mini-btn" style={{ marginLeft: 10 }} onClick={downloadVad}>
                重试
              </button>
            </div>
          )}
        </div>
      )}

      {/* ── 标点恢复模型下载卡:同 VAD,不进本地模型三态清单,没有
          「选中即启用某引擎」的语义,故不含 .radio;随无标点模型自动下载,是否生效由「标点符号」开关控制。 ── */}
      {punct && (
        <div className={`eng${punct.state === "downloaded" && !punctDownloading ? " downloaded" : ""}`}>
          <div className="eng-head" style={{ cursor: "default" }}>
            <div className="eng-main">
              <div className="eng-t">
                标点恢复 <span className="chip plain">约 {mb(punct.size_bytes)} MB</span>
              </div>
              <div className="eng-d">
                为不带标点的模型(SenseVoice、Zipformer、Zipformer 中文)补标点。由下方「标点符号」开关统管:开启(默认)随模型自动下载并生效,关闭则不下也不补;也可在此手动删除。
              </div>
            </div>
            <div className="eng-side">
              {punctDownloading ? (
                <>
                  <div className="prog" style={{ width: 130 }}>
                    <i style={{ width: `${punctPct}%` }} />
                  </div>
                  <span className="dl-meta">{punctProgress.total ? `${punctPct}%` : "下载中…"}</span>
                </>
              ) : punct.state === "downloaded" ? (
                <>
                  <span className="pill ok">
                    <i />
                    已下载 (~{mb(punct.size_bytes)} MB)
                  </span>
                  <button type="button" className="mini-btn danger" onClick={removePunct}>
                    删除
                  </button>
                </>
              ) : (
                <>
                  <span className="dl-meta">未下载</span>
                  <button type="button" className="mini-btn" onClick={downloadPunct}>
                    下载
                  </button>
                </>
              )}
            </div>
          </div>
          {punctError && (
            <div className="hint-card warn" style={{ margin: "0 16px 14px" }}>
              下载失败:{punctError}
              <button type="button" className="mini-btn" style={{ marginLeft: 10 }} onClick={downloadPunct}>
                重试
              </button>
            </div>
          )}
        </div>
      )}

      {/* ── 通用参数(全部识别引擎共用,12 项) ── */}
      <div className="grp" style={{ marginTop: 2 }}>
        <Collapse
          title="通用参数 —— 全部识别引擎共用"
          badge="12 项"
          open={commonOpen}
          onToggle={() => setCommonOpen((o) => !o)}
        >
          <SubHead>音频采样</SubHead>
          <Row label="音频采样" def="16000" desc="全链路固定 16kHz,录音层锁定" badge={FIXED} dim>
            <Num value={common.rate} step={8000} unit="Hz" disabled onChange={(n) => patchCommon({ rate: n })} />
          </Row>
          <Row label="声道" def="1" desc="固定单声道" badge={FIXED} dim>
            <Num value={common.channel} unit="ch" disabled onChange={(n) => patchCommon({ channel: n })} />
          </Row>
          <SubHead>识别强化</SubHead>
          <Row label="模拟流式输出" def="开" desc="非流式模型也逐字滚动上屏,观感一致">
            <Sw label="模拟流式输出" on={common.stream_simulate} onToggle={() => patchCommon({ stream_simulate: !common.stream_simulate })} />
          </Row>
          <Row label="热词强化" def="自动" desc="引擎不支持热词时,由 AI 整理阶段兜底纠错">
            <Seg
              options={[{ v: "auto", label: "自动" }, { v: "off", label: "关闭" }, { v: "on", label: "开启" }]}
              value={common.hotword_llm_mode}
              onChange={(v) => patchCommon({ hotword_llm_mode: v })}
            />
          </Row>
          <Row label="热词替换" def="开" desc="识别后按热词表直接替换同音错词">
            <Sw label="热词替换" on={common.hotword_replace} onToggle={() => patchCommon({ hotword_replace: !common.hotword_replace })} />
          </Row>
          <SubHead>离线模型推理</SubHead>
          <Row label="线程数" def="2" desc="增大可加快本地转写,占用更多 CPU">
            <Num value={common.num_threads} min={1} unit="" onChange={(n) => patchCommon({ num_threads: n })} />
          </Row>
          <Row label="推理后端" def="CPU" desc="有 NVIDIA 独显选 CUDA,Apple 芯片选 CoreML">
            <Seg
              options={[{ v: "cpu", label: "CPU" }, { v: "cuda", label: "CUDA" }, { v: "coreml", label: "CoreML" }]}
              value={common.provider}
              onChange={(v) => patchCommon({ provider: v })}
            />
          </Row>
          <Row label="标点符号" def="自动" desc="开启时随无标点模型自动下载标点模型并补标点;关闭则不下载也不补">
            <Seg
              options={[{ v: "auto", label: "自动" }, { v: "off", label: "关" }]}
              value={common.punctuation_mode}
              onChange={(v) => {
                patchCommon({ punctuation_mode: v });
                if (v === "auto" && punct?.state !== "downloaded" && !punctDownloading) {
                  cmd.downloadPunctModel().catch(() => {});
                }
              }}
            />
          </Row>
          <Row label="VAD 阈值" def="0.5" desc="人声判定阈值:环境嘈杂调高,轻声说话调低">
            <Num value={common.vad_threshold} step={0.1} min={0} max={1} unit="" onChange={(n) => patchCommon({ vad_threshold: n })} />
          </Row>
          <Row label="VAD 最小静音时长" def="0.2" desc="静音超过该时长才视为一段结束">
            <Num value={common.vad_min_silence_duration} step={0.1} unit="s" onChange={(n) => patchCommon({ vad_min_silence_duration: n })} />
          </Row>
          <Row label="VAD 最小说话时长" def="0.2" desc="短于该时长的声音按噪音丢弃">
            <Num value={common.vad_min_speech_duration} step={0.1} unit="s" onChange={(n) => patchCommon({ vad_min_speech_duration: n })} />
          </Row>
          <Row label="VAD 最大说话时长" def="10" desc="超长则强制切段,防止一直不断句">
            <Num value={common.vad_max_speech_duration} step={1} unit="s" onChange={(n) => patchCommon({ vad_max_speech_duration: n })} />
          </Row>
        </Collapse>
      </div>

      {toast && (
        <div
          style={{
            position: "fixed",
            left: "50%",
            bottom: 28,
            transform: "translateX(-50%)",
            background: "var(--toast-bg)",
            color: "#F2F0E9",
            fontSize: 13,
            borderRadius: 10,
            padding: "10px 18px",
            zIndex: 60,
            boxShadow: "0 6px 20px rgba(0,0,0,.2)",
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}

// ── 本地模型卡(三态 + 逐模型参数) ─────────────────────────────────────────
function LocalCard(props: {
  model: ModelStatusDto;
  selected: boolean;
  paramsOpen: boolean;
  advOpen: boolean;
  onToggleParams: () => void;
  onToggleAdv: () => void;
  onSelect: () => void;
  onDownload: () => void;
  onCancel: () => void;
  onDelete: () => void;
  sense: SenseVoiceParams;
  zip: ZipformerParams;
  funasr: FunasrParams;
  qwen: Qwen3Params;
  patchSense: (p: Partial<SenseVoiceParams>) => void;
  patchZip: (p: Partial<ZipformerParams>) => void;
  patchFunasr: (p: Partial<FunasrParams>) => void;
  patchQwen: (p: Partial<Qwen3Params>) => void;
  resetSense: () => void;
  resetZip: () => void;
  resetFunasr: () => void;
  resetQwen: () => void;
}) {
  const { model: m } = props;
  const kind = m.kind;
  const copy = LOCAL_COPY[kind] ?? { mem: "—", pro: "", con: "" };
  const sizeMb = mb(m.size_bytes);
  const downloaded = m.state === "downloaded";
  const downloading = m.state === "downloading";
  const pct =
    downloading && m.total ? Math.min(100, Math.round(((m.received ?? 0) / m.total) * 100)) : 0;

  return (
    <div className={`eng${props.selected ? " sel" : ""}${downloaded ? " downloaded" : ""}`}>
      <div className="eng-head" onClick={props.onSelect}>
        <div className="radio" />
        <div className="eng-main">
          <div className="eng-t">
            {m.display_name} <span className="chip plain">{sizeMb} MB · 内存约 {copy.mem}</span>
          </div>
          <div className="eng-d">优:{copy.pro} · 缺:{copy.con}</div>
          <CapsRow engine={kind} />
        </div>
        <div className="eng-side">
          {m.state === "not_downloaded" && (
            <>
              <span className="dl-meta">{sizeMb} MB</span>
              <button
                type="button"
                className="mini-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onToggleParams();
                }}
              >
                参数配置
              </button>
              <button
                type="button"
                className="mini-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onDownload();
                }}
              >
                下载
              </button>
            </>
          )}
          {downloading && (
            <>
              <div className="prog" style={{ width: 130 }}>
                <i style={{ width: `${pct}%` }} />
              </div>
              <span className="dl-meta">{m.total ? `${pct}%` : "下载中…"}</span>
              <button
                type="button"
                className="mini-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onToggleParams();
                }}
              >
                参数配置
              </button>
              <button
                type="button"
                className="mini-btn danger"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onCancel();
                }}
              >
                取消
              </button>
            </>
          )}
          {downloaded && (
            <>
              <span className="pill ok">
                <i />
                已下载
              </span>
              <button
                type="button"
                className="mini-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onToggleParams();
                }}
              >
                参数配置
              </button>
              <button
                type="button"
                className="mini-btn danger"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onDelete();
                }}
              >
                删除
              </button>
            </>
          )}
        </div>
      </div>

      {/* 下载前也可配置参数——本模型的逐模型参数持久化在 config.json 里,
          与下载状态无关,下载完成、切换到该引擎后才会被读取生效。 */}
      <div className={`m-params${props.paramsOpen ? " open" : ""}`}>
        <LocalParams {...props} />
      </div>
    </div>
  );
}

function LocalParams(props: {
  model: ModelStatusDto;
  advOpen: boolean;
  onToggleAdv: () => void;
  sense: SenseVoiceParams;
  zip: ZipformerParams;
  funasr: FunasrParams;
  qwen: Qwen3Params;
  patchSense: (p: Partial<SenseVoiceParams>) => void;
  patchZip: (p: Partial<ZipformerParams>) => void;
  patchFunasr: (p: Partial<FunasrParams>) => void;
  patchQwen: (p: Partial<Qwen3Params>) => void;
  resetSense: () => void;
  resetZip: () => void;
  resetFunasr: () => void;
  resetQwen: () => void;
}) {
  const kind = props.model.kind;
  let basicCount = 0;
  let advCount = 0;
  let body: ReactNode = null;
  let reset: () => void = () => {};

  if (kind === "sense_voice") {
    basicCount = 1;
    advCount = 1;
    reset = props.resetSense;
    const s = props.sense;
    body = (
      <>
        <Row label="数字格式化 (ITN)" def="开" desc="把「一百二十三」写成 123">
          <Sw label="数字格式化" on={s.use_itn} onToggle={() => props.patchSense({ use_itn: !s.use_itn })} />
        </Row>
        <Collapse title="高级参数" badge="1 项" open={props.advOpen} onToggle={props.onToggleAdv}>
          <Row label="语言" def="auto" desc="auto 自动检测,可固定 zh / en / ja / ko / yue">
            <TextIn value={s.language} width={120} onChange={(v) => props.patchSense({ language: v })} />
          </Row>
        </Collapse>
      </>
    );
  } else if (kind === "zipformer" || kind === "zipformer_zh") {
    basicCount = 6;
    reset = props.resetZip;
    const z = props.zip;
    body = (
      <>
        <Row label="最大活跃路径" def="16" desc="解码束宽:越大越准,速度越慢">
          <Num value={z.max_active_paths} onChange={(n) => props.patchZip({ max_active_paths: n })} unit="" />
        </Row>
        <Row label="建模单元" def="cjkchar+bpe" desc="分词建模单元,一般无需改动">
          <TextIn value={z.modeling_unit} width={150} onChange={(v) => props.patchZip({ modeling_unit: v })} />
        </Row>
        <Row label="端点检测" def="开" desc="自动判断一句话结束,流式断句的基础">
          <Sw label="端点检测" on={z.enable_endpoint} onToggle={() => props.patchZip({ enable_endpoint: !z.enable_endpoint })} />
        </Row>
        <Row label="规则1最小尾静音" def="2.4" desc="无论是否识别到内容,静音超时即断句">
          <Num value={z.rule1_min_trailing_silence} step={0.1} unit="s" onChange={(n) => props.patchZip({ rule1_min_trailing_silence: n })} />
        </Row>
        <Row label="规则2最小尾静音" def="0.8" desc="已识别到内容后,静音超时断句">
          <Num value={z.rule2_min_trailing_silence} step={0.1} unit="s" onChange={(n) => props.patchZip({ rule2_min_trailing_silence: n })} />
        </Row>
        <Row label="规则3最短话语长度" def="20" desc="话语超过该长度(帧)强制断句,0 为不限">
          <Num value={z.rule3_min_utterance_length} onChange={(n) => props.patchZip({ rule3_min_utterance_length: n })} unit="" />
        </Row>
      </>
    );
  } else if (kind === "funasr_nano") {
    basicCount = 7;
    advCount = 1;
    reset = props.resetFunasr;
    const f = props.funasr;
    body = (
      <>
        <div className="row ta">
          <div className="rw-main">
            <div className="rw-lb">系统提示词 <span className="def">默认 内置</span></div>
            <div className="rw-ds">传给模型内置 LLM 的 system prompt</div>
          </div>
          <textarea className="in mono" rows={1} value={f.system_prompt} onChange={(e) => props.patchFunasr({ system_prompt: e.target.value })} />
        </div>
        <div className="row ta">
          <div className="rw-main">
            <div className="rw-lb">用户提示词 <span className="def">默认 内置</span></div>
            <div className="rw-ds">转写指令前缀</div>
          </div>
          <textarea className="in mono" rows={1} value={f.user_prompt} onChange={(e) => props.patchFunasr({ user_prompt: e.target.value })} />
        </div>
        <Row label="最大生成 Token" def="512" desc="单段转写输出上限">
          <Num value={f.max_new_tokens} onChange={(n) => props.patchFunasr({ max_new_tokens: n })} unit="" />
        </Row>
        <Row label="采样温度" def="1e-6" desc="越低越确定;转写保持极低即可">
          <Num value={f.temperature} step={0.1} onChange={(n) => props.patchFunasr({ temperature: n })} unit="" />
        </Row>
        <Row label="Top-P" def="0.8" desc="采样范围">
          <Num value={f.top_p} step={0.1} onChange={(n) => props.patchFunasr({ top_p: n })} unit="" />
        </Row>
        <Row label="随机种子" def="42" desc="固定种子,输出可复现">
          <Num value={f.seed} onChange={(n) => props.patchFunasr({ seed: n })} unit="" />
        </Row>
        <Row label="ITN" def="开" desc="数字格式化">
          <Sw label="ITN" on={f.itn} onToggle={() => props.patchFunasr({ itn: !f.itn })} />
        </Row>
        <Collapse title="高级参数" badge="1 项" open={props.advOpen} onToggle={props.onToggleAdv}>
          <Row label="语言" def="auto" desc="auto 自动检测,可固定 zh / en / ja">
            <TextIn value={f.language} width={120} onChange={(v) => props.patchFunasr({ language: v })} />
          </Row>
        </Collapse>
      </>
    );
  } else if (kind === "qwen3_asr") {
    basicCount = 5;
    reset = props.resetQwen;
    const q = props.qwen;
    body = (
      <>
        <Row label="最大总长度" def="512" desc="编码 + 生成的 token 总上限">
          <Num value={q.max_total_len} onChange={(n) => props.patchQwen({ max_total_len: n })} unit="" />
        </Row>
        <Row label="最大生成 Token" def="128" desc="单段转写输出上限">
          <Num value={q.max_new_tokens} onChange={(n) => props.patchQwen({ max_new_tokens: n })} unit="" />
        </Row>
        <Row label="采样温度" def="1e-6" desc="越低越确定;转写保持极低即可">
          <Num value={q.temperature} step={0.1} onChange={(n) => props.patchQwen({ temperature: n })} unit="" />
        </Row>
        <Row label="Top-P" def="0.8" desc="采样范围">
          <Num value={q.top_p} step={0.1} onChange={(n) => props.patchQwen({ top_p: n })} unit="" />
        </Row>
        <Row label="随机种子" def="42" desc="固定种子,输出可复现">
          <Num value={q.seed} onChange={(n) => props.patchQwen({ seed: n })} unit="" />
        </Row>
      </>
    );
  }

  return (
    <>
      <div className="cfg-h" style={{ marginTop: 12 }}>
        参数配置
        <span className="cfg-act">
          <span className="def">
            仅本模型 · {basicCount} 项常用{advCount ? ` + ${advCount} 项高级` : ""}
          </span>
          <button type="button" className="mini-btn" onClick={reset}>
            恢复默认
          </button>
        </span>
      </div>
      <div className="cfg-card">{body}</div>
    </>
  );
}
