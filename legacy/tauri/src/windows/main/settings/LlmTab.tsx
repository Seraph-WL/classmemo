import { useEffect, useRef, useState, type ReactNode } from "react";
import { cmd, DEFAULT_LLM_PARAMS } from "../../../lib/ipc";
import type { AppConfig, LlmParams, LlmProviderPreset, LlmTemplate } from "../../../lib/ipc";
import { shouldApplyPrefilledSecret, shouldPersistSecretOnAutoSave } from "../../../lib/secretPrefill";

// ── 小控件(与 AsrTab.tsx 同款,未导出复用——本任务不改 AsrTab.tsx,各自维护
// 一份即可,组件都很小)。 ──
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

// 密钥 kind 前缀(密钥回显):必须与 Rust `llm::key_name` 生成的
// `llm_key_<provider>` 逐字一致——`reveal_secret` 命令按白名单
// (`config::is_valid_secret_kind`)比对,`provider` 取 `list_llm_providers`
// 返回的 id,不在前端另起一份可能漂移的服务商表。
//
// 交互(同 AsrTab):进入页面 / 切换服务商时,若该商的
// Key 已存,直接经守卫命令取回真值预填进 type=password 输入框(原生真实
// 长度掩码点);小眼睛只切 password↔text,一次点击即明文。
const LLM_KEY_PREFIX = "llm_key_";

function Row({
  label,
  def,
  desc,
  badge,
  children,
}: {
  label: string;
  def?: string;
  desc: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="row">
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

/** 折叠区块(生成参数)。同 AsrTab 的 Collapse(含底部「收起」+
 * 收起后折叠头带回视野,保证长区块从任意滚动位置都双向可开合)。 */
function Collapse({
  title,
  badge,
  open,
  onToggle,
  children,
}: {
  title: string;
  badge: string;
  open: boolean;
  onToggle: () => void;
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
        <button type="button" className="adv-close" onClick={collapseFromBottom}>
          收起
          <Chevron />
        </button>
      </div>
    </>
  );
}

/** 内置模板的固定简介文案(逐字对齐设计稿 `#tplList` 卡片的 `.eng-d`);
 * 自定义模板没有手写简介,退化为「正文前 26 字 + …」(对齐设计稿
 * `tplSave()` 新建自定义卡时的同款截断逻辑)。 */
function templateDesc(t: LlmTemplate): string {
  if (t.id === "classroom") return "拆分学生事件、标签、严重度、待办";
  if (t.id === "parent_contact") return "侧重家长诉求、承诺事项和跟进待办";
  if (!t.body.trim()) return "(空模板)";
  return t.body.length > 26 ? `${t.body.slice(0, 26)}…` : t.body;
}

/** 模板卡右上角 chip:自定义 → 「自定义」;内置且是「课堂观察」(唯一出厂
 * 默认模板)→ 「默认 · 内置」;其余内置 → 「内置」。逐条对应设计稿三张
 * 示例卡的固定 chip 文案,不随「当前是否启用」变化(设计稿 `tplSel()` 也只
 * 切 `.sel` 样式,不改 chip 文字)。 */
function templateChip(t: LlmTemplate): ReactNode {
  if (!t.builtin) return <span className="chip plain">自定义</span>;
  return t.id === "classroom" ? <span className="chip tag">默认 · 内置</span> : <span className="chip plain">内置</span>;
}

const OLLAMA_NOT_FOUND_PREFIX = "ollama_not_found:";

/**
 * AI 模型设置页:pixel-copy 自设计原型。服务商 pill 网格 + 连接卡(Key/模型/Base URL + 测试连接)+
 * Ollama 未检测到时的安装引导卡 + 生成参数(本产品新增,折叠收起)+ 解析
 * 模板列表(单选启用 + 编辑抽屉)。
 *
 * 保存策略(镜像 AsrTab 的两套既有模式):
 * - 服务商切换:立即持久化(镜像 `set_asr_engine`,不防抖——这是一次明确的
 *   离散选择,不是连续输入)。
 * - 模型名 / 自定义 Base URL / 生成参数:改动即防抖 350ms 落盘(镜像
 *   `persist(section, value)`),整体走 `save_llm_settings`(单一 patch,不
 *   分 section——就是一个 `LlmSettingsPatch` 结构)。
 * - API Key:字段失焦(onBlur)即自动保存(粘贴 Key 后切服务商
 *   /切 tab 不保存就丢失、悬浮球一直错误态的痛点);切服务商前、卸载/关窗前
 *   也各兜底 flush 一次未落盘的 Key;不再提供显式「保存」按钮(
 *   点按钮前必先失焦,失焦本身已经自动保存,显式按钮只是多余的第二次保存)。
 *   ★铁律:Key 只在用户真正改动过(dirty)且非空时写(`shouldPersistSecretOnAutoSave`),
 *   绝不把预填回的真值/掩码占位无意义地覆盖回真实 Key。
 * - 模板 CRUD:每次操作立即调用对应命令(新建/编辑/删除/切换启用都是离散
 *   操作,不是连续输入,不需要防抖)。
 *
 * Base URL 行的展示口径:「仅 provider===custom 时可见」,但
 * 设计稿画面上这一行始终存在(只是内容随服务商变化)。这里取两者交集:
 * 行始终展示(信息透明,用户能看到即将请求的地址),但只有 `custom` 时是
 * 可编辑 `<input>`,其余 6 个服务商展示只读的预设地址(disabled input,
 * 值来自 `list_llm_providers` 返回的预设表,不在前端另起一份可能漂移的
 * 手抄副本)。
 */
export default function LlmTab() {
  const [loaded, setLoaded] = useState(false);
  const [providers, setProviders] = useState<LlmProviderPreset[]>([]);
  const [keyStatus, setKeyStatus] = useState<Record<string, boolean>>({});

  const [provider, setProvider] = useState("deepseek");
  const [modelPerProvider, setModelPerProvider] = useState<Record<string, string>>({});
  const [baseUrlCustom, setBaseUrlCustom] = useState("");
  // 生成参数分商保存:state 持有整张 map,当前服务商的
  // 展示值从 map 派生 + DEFAULT_LLM_PARAMS 兜底——切换服务商自动还原该商
  // 自己的参数,互不串扰。
  const [paramsPerProvider, setParamsPerProvider] = useState<Record<string, LlmParams>>({});
  const params = paramsPerProvider[provider] ?? DEFAULT_LLM_PARAMS;

  const [keyInput, setKeyInput] = useState("");
  const [showKey, setShowKey] = useState(false);
  // 自动保存的行内反馈:成功一次性 "已自动保存 ✓"(轻量瞬时),失败红字
  // 且保留用户已输入值。
  const [keyAutoSaved, setKeyAutoSaved] = useState(false);
  const [keyErr, setKeyErr] = useState("");
  const keyAutoSavedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 密钥回显:用户本次是否改动过预填的 Key——未改动就不在保存时重写
  // config.json(避免无意义的密钥落盘写入)。切服务商 / 保存成功后清回 false。
  const [keyDirty, setKeyDirty] = useState(false);
  // 竞态守卫:快速连点服务商 pill 时,前一个商的 reveal_secret 可能后到——
  // 回填前核对"当前选中的还是不是发起取回时的那个商",不是就丢弃结果。
  const providerRef = useRef("deepseek");
  // dirty 的实时镜像(同 AsrTab.tsx):`prefillKey` 里
  // `await cmd.revealSecret(...)` 落地时,除了核对服务商有没有变,还要核对
  // 这段等待期里用户是不是已经开始输入——直接读 `keyDirty` state 会因为闭包
  // 捕获的是发起取回那一刻的旧值而永远判断成"未弄脏"。见
  // `lib/secretPrefill.ts` 顶部文档注释。
  const keyDirtyRef = useRef(false);

  const [testState, setTestState] = useState<"idle" | "busy" | "ok" | "err">("idle");
  const [testMsg, setTestMsg] = useState("");

  const [advOpen, setAdvOpen] = useState(false);

  const [activeTemplateId, setActiveTemplateId] = useState("classroom");
  const [templates, setTemplates] = useState<LlmTemplate[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [drawName, setDrawName] = useState("");
  const [drawBody, setDrawBody] = useState("");

  const [toast, setToast] = useState("");
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 还挂着的防抖 patch(模型名 / Base URL / 生成参数):卸载/关窗兜底时若
  // 定时器尚未触发就立即 flush,避免"改了名立刻切 tab(<350ms)"丢改动。
  const pendingPatchRef = useRef<{
    provider: string;
    model_per_provider: Record<string, string>;
    base_url_custom: string;
    params_per_provider: Record<string, LlmParams>;
  } | null>(null);

  function flash(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast(""), 1600);
  }

  function applyConfig(c: AppConfig) {
    setProvider(c.llm.provider);
    providerRef.current = c.llm.provider;
    setModelPerProvider(c.llm.model_per_provider);
    setBaseUrlCustom(c.llm.base_url_custom);
    setParamsPerProvider(c.llm.params_per_provider);
    setActiveTemplateId(c.llm.active_template_id);
    setTemplates(c.llm.templates);
  }

  /** 密钥预填:该服务商的 Key 已存则经守卫命令取回真值填进输入框
   * (type=password → 原生真实长度掩码点),未存则清空;dirty 一并清零。
   * 回填前用 providerRef 核对当前选中商,防止快速切换时旧结果串框。 */
  async function prefillKey(id: string, stored: boolean) {
    // 先同步清空:切换服务商的瞬间不能让上一个商的 Key 残留在输入框里
    // (哪怕是掩码态),取回结果到达后再回填。
    setKeyInput("");
    setKeyDirty(false);
    keyDirtyRef.current = false;
    if (!stored) return;
    try {
      const v = await cmd.revealSecret(`${LLM_KEY_PREFIX}${id}`);
      // 两层竞态都要过:目标没漂移(还是发起取回时的那个服务商) && 期间
      // 用户没有已经开始输入(dirty 竞态,见 lib/secretPrefill.ts)。
      if (providerRef.current === id && shouldApplyPrefilledSecret(keyDirtyRef.current)) {
        setKeyInput(v);
        setKeyDirty(false);
        keyDirtyRef.current = false;
      }
    } catch {
      /* 未保存或密钥读取失败:保持为空,不打扰用户 */
    }
  }

  useEffect(() => {
    Promise.all([cmd.getConfig(), cmd.listLlmProviders(), cmd.getLlmKeyStatus()]).then(
      ([c, provs, ks]) => {
        applyConfig(c);
        setProviders(provs);
        setKeyStatus(ks);
        setLoaded(true);
        prefillKey(c.llm.provider, ks[c.llm.provider] ?? false);
      },
    );
  }, []);

  function saveNow(patch: {
    provider: string;
    model_per_provider: Record<string, string>;
    base_url_custom: string;
    params_per_provider: Record<string, LlmParams>;
  }) {
    // 清掉任何还挂着的防抖定时器——否则
    // selectProvider() 的立即保存之后,前一次 updateModel/updateParams 留下
    // 的 350ms 定时器仍会触发,用旧 patch 把刚保存的新值覆盖回去(经典的
    // "立即保存 vs 防抖保存"竞态)。
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    pendingPatchRef.current = null;
    cmd
      .saveLlmSettings(patch)
      .then(() => flash("已保存"))
      .catch((e) => flash(`保存失败:${String(e)}`));
  }

  function saveDebounced(patch: {
    provider: string;
    model_per_provider: Record<string, string>;
    base_url_custom: string;
    params_per_provider: Record<string, LlmParams>;
  }) {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    pendingPatchRef.current = patch;
    saveTimer.current = setTimeout(() => saveNow(patch), 350);
  }

  function selectProvider(id: string) {
    if (id === provider) return;
    // 切服务商前先兜底保存当前商未落盘的 Key——下面 prefillKey 会清空 keyInput,
    // 不先 flush 就正是"粘了 Key 没保存就切走 → 静默丢失"痛点。
    // autoSaveKey 捕获调用那一刻的 provider,即使 state 随后切走也写对商。
    void autoSaveKey();
    setProvider(id);
    providerRef.current = id;
    setShowKey(false);
    setTestState("idle");
    setTestMsg("");
    // 切换服务商后按新商重新预填(已存→取回真值掩码显示;未存→清空)。
    prefillKey(id, keyStatus[id] ?? false);
    saveNow({
      provider: id,
      model_per_provider: modelPerProvider,
      base_url_custom: baseUrlCustom,
      params_per_provider: paramsPerProvider,
    });
  }

  function updateModel(v: string) {
    // 先算出 next、setState,再在函数体里(而不是
    // updater 回调里)调用 saveDebounced——updater 回调必须是纯函数,
    // StrictMode 下会被有意调用两次以侦测副作用,写在里面会导致
    // saveDebounced(进而 setTimeout)被触发两次。
    const next = { ...modelPerProvider, [provider]: v };
    setModelPerProvider(next);
    saveDebounced({
      provider,
      model_per_provider: next,
      base_url_custom: baseUrlCustom,
      params_per_provider: paramsPerProvider,
    });
  }

  function updateBaseUrlCustom(v: string) {
    setBaseUrlCustom(v);
    saveDebounced({
      provider,
      model_per_provider: modelPerProvider,
      base_url_custom: v,
      params_per_provider: paramsPerProvider,
    });
  }

  function updateParams(patch: Partial<LlmParams>) {
    // 同 updateModel:先算出 next、setState,再调用 saveDebounced,不放进
    // updater 回调(理由同上)。
    const cur = paramsPerProvider[provider] ?? DEFAULT_LLM_PARAMS;
    const next = { ...paramsPerProvider, [provider]: { ...cur, ...patch } };
    setParamsPerProvider(next);
    saveDebounced({
      provider,
      model_per_provider: modelPerProvider,
      base_url_custom: baseUrlCustom,
      params_per_provider: next,
    });
  }

  function flashKeyAutoSaved() {
    setKeyAutoSaved(true);
    if (keyAutoSavedTimer.current) clearTimeout(keyAutoSavedTimer.current);
    keyAutoSavedTimer.current = setTimeout(() => setKeyAutoSaved(false), 1800);
  }

  /** 失焦 / 切服务商前 / 卸载兜底:把当前服务商未落盘的 Key 自动保存。
   * ★铁律:只在真正改动过且非空时写(`shouldPersistSecretOnAutoSave`),绝不
   * 把预填真值/掩码占位覆盖回真实 Key。免 Key 的服务商(Ollama)不写。
   * 捕获调用那一刻的 `provider`,避免切服务商竞态写错商;失败内联红字且
   * 保留用户已输入值。 */
  async function autoSaveKey() {
    const preset = providers.find((p) => p.id === provider);
    if (!(preset?.needs_key ?? true)) return;
    if (!shouldPersistSecretOnAutoSave(keyDirty, keyInput)) return;
    const target = provider;
    const v = keyInput.trim();
    setKeyErr("");
    try {
      await cmd.setLlmKey(target, v);
      setKeyStatus((prev) => ({ ...prev, [target]: true }));
      // 仅当期间没切走服务商才清 dirty(切走了由 prefillKey 负责重置状态)。
      if (providerRef.current === target) {
        setKeyDirty(false);
        keyDirtyRef.current = false;
      }
      flashKeyAutoSaved();
    } catch (e) {
      setKeyErr(`自动保存失败:${String(e)}`);
    }
  }

  // 卸载兜底:点 tab 通常已触发 onBlur;为覆盖"未经 blur 直接卸载/关窗"
  // 的路径,卸载前再兜底 flush 未落盘的 Key + 还挂着的防抖 patch。flushRef 每
  // 次渲染刷新,让 cleanup 读到最新闭包而非挂载初值。
  const flushRef = useRef(() => {});
  flushRef.current = () => {
    void autoSaveKey();
    if (saveTimer.current && pendingPatchRef.current) saveNow(pendingPatchRef.current);
  };
  useEffect(() => () => flushRef.current(), []);

  async function testConn() {
    setTestState("busy");
    setTestMsg("");
    try {
      const r = await cmd.testLlmConnection();
      setTestState("ok");
      setTestMsg(r.message);
    } catch (e) {
      const msg = String(e);
      setTestState("err");
      setTestMsg(msg.startsWith(OLLAMA_NOT_FOUND_PREFIX) ? msg.slice(OLLAMA_NOT_FOUND_PREFIX.length) : msg);
    }
  }

  function selectTemplate(id: string) {
    if (id === activeTemplateId) return;
    setActiveTemplateId(id);
    cmd
      .setActiveTemplate(id)
      .then(() => flash("已启用该模板"))
      .catch((e) => flash(`切换失败:${String(e)}`));
  }

  function openNewTemplate() {
    setEditingId(null);
    setDrawName("");
    setDrawBody("");
    setDrawerOpen(true);
  }
  function openEditTemplate(t: LlmTemplate) {
    setEditingId(t.id);
    setDrawName(t.name);
    setDrawBody(t.body);
    setDrawerOpen(true);
  }

  async function saveTemplateDrawer() {
    const name = drawName.trim() || "未命名模板";
    try {
      await cmd.saveTemplate({ id: editingId ?? "", name, body: drawBody, builtin: false });
      const c = await cmd.getConfig();
      setTemplates(c.llm.templates);
      setActiveTemplateId(c.llm.active_template_id);
      setDrawerOpen(false);
      flash("模板已保存");
    } catch (e) {
      flash(`保存失败:${String(e)}`);
    }
  }

  async function deleteTemplate(id: string) {
    try {
      await cmd.deleteTemplate(id);
      const c = await cmd.getConfig();
      setTemplates(c.llm.templates);
      setActiveTemplateId(c.llm.active_template_id);
      flash("模板已删除");
    } catch (e) {
      flash(`删除失败:${String(e)}`);
    }
  }

  if (!loaded) {
    return <div style={{ padding: 8, color: "var(--ink-3)", fontSize: 13 }}>加载中…</div>;
  }

  const curPreset = providers.find((p) => p.id === provider);
  const needsKey = curPreset?.needs_key ?? true;
  const hasKey = keyStatus[provider] ?? false;
  const isCustom = provider === "custom";
  const resolvedBaseUrl = isCustom ? baseUrlCustom : curPreset?.base_url ?? "";
  const showOllamaGuide = provider === "ollama" && testState !== "ok";

  return (
    <div>
      <p style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.8, marginBottom: 4 }}>
        把转写文字整理成「学生 + 事件 + 待办」的大脑。各服务商的 Key 与模型分开保存,切换不丢配置。
      </p>

      <div className="sec-label" style={{ marginTop: 8 }}>
        服务商
      </div>
      <div className="grp" style={{ padding: "12px 14px", display: "flex", flexWrap: "wrap", gap: 7 }}>
        {providers.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`seg-pill${p.id === provider ? " on" : ""}`}
            onClick={() => selectProvider(p.id)}
          >
            {p.name}
            {!p.needs_key && <span style={{ fontSize: 9.5, opacity: 0.75 }}> 免Key</span>}
          </button>
        ))}
      </div>

      <div className="sec-label">连接</div>
      <div className="grp">
        <div className="frm" style={{ gridTemplateColumns: "96px 1fr" }}>
          <label>API Key</label>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <div className="pw-wrap" style={{ flex: 1 }}>
              <input
                className="in mono"
                type={showKey ? "text" : "password"}
                value={keyInput}
                disabled={!needsKey}
                placeholder={
                  !needsKey ? "本地 Ollama 无需 Key" : hasKey ? "留空则保持已保存的 Key" : "粘贴该服务商的 API Key"
                }
                onChange={(e) => {
                  keyDirtyRef.current = true;
                  setKeyDirty(true);
                  setKeyErr("");
                  setKeyInput(e.target.value);
                }}
                onBlur={autoSaveKey}
              />
              <button type="button" className="pw-eye" onClick={() => setShowKey((s) => !s)} title="显示/隐藏">
                <EyeIcon />
              </button>
            </div>
            {keyAutoSaved && (
              <span style={{ fontSize: 12, color: "var(--teal)", whiteSpace: "nowrap" }}>已自动保存 ✓</span>
            )}
            {keyErr && (
              <span style={{ fontSize: 12, color: "var(--red)", whiteSpace: "nowrap" }}>{keyErr}</span>
            )}
          </div>

          <label>模型名</label>
          <input
            className="in mono"
            placeholder="模型 ID"
            value={modelPerProvider[provider] ?? ""}
            onChange={(e) => updateModel(e.target.value)}
          />

          <label>Base URL</label>
          <input
            className="in mono"
            placeholder={isCustom ? "填 OpenAI 兼容接口地址,如 https://…/v1" : "OpenAI 兼容接口地址"}
            value={resolvedBaseUrl}
            disabled={!isCustom}
            onChange={(e) => updateBaseUrlCustom(e.target.value)}
          />
        </div>
        <div className="row" style={{ borderTop: "1px solid var(--line-2)" }}>
          <button type="button" className="btn btn-primary" disabled={testState === "busy"} onClick={testConn}>
            测试连接
          </button>
          {testState === "busy" && (
            <span className="pill busy">
              <i />
              连接中…
            </span>
          )}
          {testState === "ok" && (
            <span className="pill ok">
              <i />
              {testMsg}
            </span>
          )}
          {testState === "err" && (
            <span className="pill err">
              <i />
              {testMsg}
            </span>
          )}
        </div>
      </div>

      {showOllamaGuide && (
        <div className="guide-card">
          <h4>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 9v4M12 17h.01" />
              <circle cx="12" cy="12" r="9" />
            </svg>
            未检测到本地 Ollama
          </h4>
          <ol>
            <li>
              前往{" "}
              <a className="link" href="https://ollama.com" target="_blank" rel="noreferrer">
                ollama.com
              </a>{" "}
              下载安装(免费)
            </li>
            <li>
              终端运行 <code>ollama pull qwen2.5:7b</code> 拉取模型
            </li>
            <li>回到这里点「重新检测」</li>
          </ol>
          <button type="button" className="mini-btn" disabled={testState === "busy"} onClick={testConn}>
            重新检测
          </button>
          <span style={{ fontSize: 11.5, color: "var(--ink-3)", marginLeft: 10 }}>
            本地整理:文本不出本机,速度取决于电脑性能
          </span>
        </div>
      )}

      <div className="sec-label">
        生成参数
        <span className="chip todo" style={{ letterSpacing: 0 }}>
          本产品新增
        </span>
      </div>
      <div className="grp">
        <Collapse title="高级 · 生成参数" badge="3 项" open={advOpen} onToggle={() => setAdvOpen((o) => !o)}>
          <Row label="温度 temperature" def="0.2" desc="越低越稳定克制,越高越发散;学情解析建议 ≤ 0.5">
            <div className="range-wrap">
              <input
                type="range"
                min={0}
                max={2}
                step={0.1}
                value={params.temperature ?? 0}
                onChange={(e) => updateParams({ temperature: Number(e.target.value) })}
              />
              <span className="rv">{(params.temperature ?? 0).toFixed(1)}</span>
            </div>
          </Row>
          <Row label="采样范围 top_p" def="1.0" desc="与温度二选一调整即可,不建议同时改动">
            <div className="range-wrap">
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={params.top_p ?? 0}
                onChange={(e) => updateParams({ top_p: Number(e.target.value) })}
              />
              <span className="rv">{(params.top_p ?? 0).toFixed(2)}</span>
            </div>
          </Row>
          <Row label="最大输出 max_tokens" def="1024" desc="一次整理可生成的上限;一堂课的口述通常 512 就够">
            <div className="num-wrap">
              <input
                type="number"
                step={256}
                value={params.max_tokens ?? 0}
                onChange={(e) => updateParams({ max_tokens: Number(e.target.value) })}
              />
              <span className="unit">tok</span>
            </div>
          </Row>
        </Collapse>
      </div>

      <div className="sec-label">
        解析模板 · 单选启用
        <button type="button" className="mini-btn" onClick={openNewTemplate}>
          ＋ 新建模板
        </button>
      </div>
      <div>
        {templates.map((t) => (
          <div
            key={t.id}
            className={`eng tpl${t.id === activeTemplateId ? " sel" : ""}`}
            onClick={() => selectTemplate(t.id)}
          >
            <div className="eng-head">
              <div className="radio" />
              <div className="eng-main">
                <div className="eng-t">
                  {t.name} {templateChip(t)}
                </div>
                <div className="eng-d">{templateDesc(t)}</div>
              </div>
              <div className="eng-side">
                <button
                  type="button"
                  className="mini-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    openEditTemplate(t);
                  }}
                >
                  编辑
                </button>
                {!t.builtin && (
                  <button
                    type="button"
                    className="mini-btn danger"
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteTemplate(t.id);
                    }}
                  >
                    删除
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className={`drawer${drawerOpen ? " open" : ""}`}>
        <input
          className="in"
          placeholder="模板名称,如:续费沟通、公开课记录…"
          style={{ marginBottom: 9 }}
          value={drawName}
          onChange={(e) => setDrawName(e.target.value)}
        />
        <textarea
          placeholder="写这个场景下希望 AI 怎么整理…"
          value={drawBody}
          onChange={(e) => setDrawBody(e.target.value)}
        />
        <div style={{ display: "flex", gap: 9, marginTop: 10 }}>
          <button type="button" className="btn btn-primary" onClick={saveTemplateDrawer}>
            保存
          </button>
          <button type="button" className="btn btn-quiet" onClick={() => setDrawerOpen(false)}>
            取消
          </button>
        </div>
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
