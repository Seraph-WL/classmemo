import { OrganizeTemplateSettings } from "./OrganizeTemplateSettings";
import { HotwordSettings } from "./HotwordSettings";
import { ShortcutSettings } from "./ShortcutSettings";
import { ReminderSettings } from "./ReminderSettings";
import { DesktopUpdateSettings } from "./DesktopUpdateSettings";
import { useEffect, useState } from "react";
import {
  ArchiveRestore,
  ArrowDownToLine,
  Cloud,
  CloudCog,
  Database,
  Download,
  Eye,
  FileInput,
  HardDrive,
  Info,
  KeyRound,
  Laptop,
  Mic,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Volume2,
  WandSparkles,
} from "lucide-react";
import { createWebDavHandoff, syncStatusLabel } from "@classmemo/shared";
import type {
  Capability,
  Entity,
  ModelDescriptor,
  ProviderProfile,
  ProviderProtocol,
  SyncConfig,
  SyncConflict,
  SyncStatus,
  Task,
} from "@classmemo/shared";
import {
  bridge,
  capabilityLabels,
  displayDate,
  kindLabels,
  request,
} from "../api";
import { useApp } from "../app-context";
import {
  useDirty,
  useEntities,
  useGuardedClose,
  useOperation,
  useResource,
} from "../hooks";
import { SpeakButton, TaskCard } from "../components/controls";
import { PaddleOcrSettings } from "../components/PaddleOcrPack";
import { presetProfile, protocolCapabilities, providerPresets } from "./provider-presets";
import { LegacyImportReport } from "../components/LegacyImportReport";
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  InlineError,
  Loading,
  PageHeader,
  Pagination,
  Panel,
  Tabs,
} from "../components/ui";

const protocolNames: Record<ProviderProtocol, string> = {
  "openai-compatible": "OpenAI 兼容接口",
  ollama: "Ollama",
  anthropic: "Anthropic",
  doubao: "豆包",
  "sherpa-onnx": "Sherpa ONNX 本地语音",
  "system-tts": "系统语音朗读",
};
const capabilities: Capability[] = ["asr", "tts", "text", "vision"];

export type DesktopSection = "providers" | "sync" | "data" | "update" | "shortcuts" | "reminders";
export function SettingsSection({ section }: { section: DesktopSection }) {
  switch (section) {
    case "providers": return <><ProviderSettings /><OrganizeTemplateSettings /><HotwordSettings /></>;
    case "sync": return <SyncSettings />;
    case "data": return <DataSettings />;
    case "reminders": return <ReminderSettings />;
    case "update": return <DesktopUpdateSettings />;
    case "shortcuts": return <ShortcutSettings />;
  }
}

export function SettingsPage() {
  const app = useApp();
  const section = app.route.action;
  const requestedTab = section === "reminders" || section === "update" || section === "sync" || section === "data" ? section : "providers";
  const [tab, setTab] = useState<typeof requestedTab>(requestedTab);
  useEffect(() => setTab(requestedTab), [app.route, requestedTab]);
  const changeTab = async (next: typeof tab) => {
    if (
      app.hasUnsavedChanges() &&
      !(await app.confirm({
        title: "离开当前设置？",
        message: "当前设置尚未保存，离开后会放弃这些修改。",
        cancelLabel: "继续编辑",
        confirmLabel: "放弃修改并离开",
        danger: true,
      }))
    )
      return;
    setTab(next);
  };
  return (
    <>
      <PageHeader
        title="设置"
        description="按照自己的教学习惯，选择模型、同步方式与数据管理。"
      />
      <div className="mb">
        <Tabs
          options={[
            { id: "providers", label: "模型与语音" },
            { id: "sync", label: "多设备同步" },
            { id: "data", label: "数据与备份" },
            { id: "reminders", label: "系统提醒" },
            { id: "update", label: "桌面更新" },
          ]}
          value={tab}
          onChange={(next) => void changeTab(next)}
        />
      </div>
      <SettingsSection section={tab} />
    </>
  );
}

function ProviderSettings() {
  const app = useApp();
  const [editor, setEditor] = useState<ProviderProfile | "new" | null>(null);
  const [preset, setPreset] = useState<ProviderProfile | null>(null);
  const [suggested, setSuggested] = useState("");
  const [filter, setFilter] = useState<"all" | "local" | "cloud">("all");
  const [testResult, setTestResult] = useState<{
    id: string;
    ok: boolean;
    message: string;
  } | null>(null);
  const op = useOperation();
  const catalog = useResource<ModelDescriptor[]>("models.catalog", () =>
    request("models.catalog"),
  );
  const visible = app.providers.filter(
    (item) => filter === "all" || item.location === filter,
  );
  const test = async (profile: ProviderProfile) => {
    const result = await op.run(() =>
      request<{ ok: boolean; message: string }>("providers.test", {
        id: profile.id,
      }),
    );
    if (result) setTestResult({ id: profile.id, ...result });
  };
  const remove = async (profile: ProviderProfile) => {
    if (
      !(await app.confirm({
        title: `移除“${profile.name}”？`,
        message: "该服务配置和凭据将删除，已有记录和任务结果不会改变。",
        confirmLabel: "移除配置",
        danger: true,
      }))
    )
      return;
    const result = await op.run(
      () => request("providers.delete", { id: profile.id }),
      "模型配置已移除",
    );
    if (result !== undefined) app.refresh();
  };
  const install = async (model: ModelDescriptor) => {
    const result = await op.run(
      () => request<Task>("models.install", { id: model.id }),
      "模型下载已加入后台任务",
    );
    if (result) app.refresh();
  };
  const removeModel = async (model: ModelDescriptor) => {
    if (
      !(await app.confirm({
        title: `移除本地模型“${model.name}”？`,
        message:
          "下载的模型文件将从本机删除，使用它的语音配置需要重新选择模型。",
        confirmLabel: "移除模型文件",
        danger: true,
      }))
    )
      return;
    const result = await op.run(
      () => request("models.remove", { id: model.id }),
      "本地模型已移除",
    );
    if (result !== undefined) app.refresh();
  };
  const configureModel = (model: ModelDescriptor) => {
    setPreset({
      id: crypto.randomUUID(),
      name: model.name,
      protocol: "sherpa-onnx",
      location: "local",
      enabled: true,
      capabilities: ["asr"],
      defaults: [],
      model: model.engine || model.id,
      modelPath: model.modelPath || "",
    });
  };
  return (
    <>
      <div className="info-box">
        <ShieldCheck />
        <div>
          文字记录、班级和习题保存在本地。模型只有在你主动调用时处理相应材料；云端服务使用你自己的账户，密钥不随业务数据同步。
        </div>
      </div>
      <div className="capability-grid">
        {capabilities.map((capability) => {
          const available = app.providers.filter(
            (profile) =>
              profile.enabled && profile.capabilities.includes(capability),
          );
          const preferred = available.find((profile) =>
            profile.defaults?.includes(capability),
          );
          const Icon =
            capability === "asr"
              ? Mic
              : capability === "tts"
                ? Volume2
                : capability === "vision"
                  ? Eye
                  : WandSparkles;
          return (
            <div className="capability-card" key={capability}>
              <Icon />
              <h3>{capabilityLabels[capability]}</h3>
              <p>
                {preferred?.name ||
                  (available.length
                    ? `${available.length} 个可用服务`
                    : "尚未配置")}
              </p>
            </div>
          );
        })}
      </div>
      <div className="toolbar">
        <Tabs
          options={[
            { id: "all", label: "全部服务" },
            { id: "local", label: "本地模型" },
            { id: "cloud", label: "云端服务" },
          ]}
          value={filter}
          onChange={setFilter}
        />
        {filter === "cloud" && (
          <select aria-label="从云端预设添加服务" value="" onChange={event => {
            setSuggested(event.target.value);
            setEditor("new");
          }}>
            <option value="">选择云端服务商…</option>
            {providerPresets.filter(item => item.protocol !== "ollama").map(item => (
              <option key={item.id} value={item.id}>
                {item.name} · {item.capabilities.map(cap => capabilityLabels[cap]).join("、")}
              </option>
            ))}
          </select>
        )}
        <Button tone="primary" icon={Plus} onClick={() => setEditor("new")}>
          添加模型服务
        </Button>
      </div>
      <InlineError error={op.error} />
      {visible.length ? (
        <div className="settings-grid">
          {visible.map((profile) => (
            <div className="provider-card" key={profile.id}>
              <div className="provider-header">
                <div className="provider-icon">
                  {profile.location === "local" ? <Laptop /> : <Cloud />}
                </div>
                <div className="grow">
                  <h3 className="provider-name">{profile.name}</h3>
                  <p className="provider-desc">
                    {protocolNames[profile.protocol]} ·{" "}
                    {profile.model ||
                      (profile.protocol === "system-tts"
                        ? "系统默认声音"
                        : "未指定模型")}
                  </p>
                </div>
                <Badge tone={profile.enabled ? "green" : ""}>
                  {profile.enabled ? "已启用" : "已停用"}
                </Badge>
              </div>
              <div className="provider-capabilities">
                {profile.capabilities.map((capability) => (
                  <Badge
                    key={capability}
                    tone={profile.defaults?.includes(capability) ? "blue" : ""}
                  >
                    {capabilityLabels[capability]}
                    {profile.defaults?.includes(capability) ? " · 默认" : ""}
                  </Badge>
                ))}
              </div>
              <div className="provider-footer">
                <span className="subtle tiny">
                  {profile.location === "local"
                    ? "本机处理"
                    : profile.hasCredential
                      ? "密钥已保存"
                      : "未保存密钥"}
                </span>
                <div className="button-group">
                  <Button
                    small
                    busy={op.busy}
                    onClick={() => void test(profile)}
                  >
                    连接测试
                  </Button>
                  <IconButton
                    icon={Pencil}
                    label={`编辑${profile.name}`}
                    onClick={() => setEditor(profile)}
                  />
                  <IconButton
                    icon={Trash2}
                    danger
                    label={`移除${profile.name}`}
                    onClick={() => void remove(profile)}
                  />
                </div>
              </div>
              {testResult?.id === profile.id && (
                <div
                  className={`info-box mt-sm ${testResult.ok ? "" : "warning"}`}
                  role="status"
                >
                  <Info />
                  {testResult.message}
                </div>
              )}
              {profile.capabilities.includes("tts") && profile.enabled && (
                <div className="mt-sm">
                  <SpeakButton
                    text="你好，欢迎使用 ClassMemo。"
                    providerId={profile.id}
                  />
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <Panel>
          <EmptyState
            icon={CloudCog}
            title="选择适合你的模型服务"
            description={filter === "local" ? "添加 Ollama 服务，或从本地语音模型目录选择已安装的引擎。" : "添加服务时可以选择 DeepSeek、千问、豆包、Kimi、OpenAI 等预设，或填写自定义接口。"}
            action={
              <Button
                tone="primary"
                icon={Plus}
                onClick={() => setEditor("new")}
              >
                添加第一个服务
              </Button>
            }
          />
        </Panel>
      )}
      {filter !== "cloud" && <div className="mt">
        <PaddleOcrSettings />
      </div>}
      {filter !== "cloud" && <div className="mt">
        <Panel
          title="本地语音模型"
          action={
            <Button
              small
              tone="ghost"
              icon={RefreshCw}
              onClick={catalog.reload}
            >
              刷新
            </Button>
          }
        >
          <div className="panel-body">
            <p className="subtle tiny">
              下载完成后创建语音服务，模型权重仅保存在当前设备。
            </p>
            <InlineError error={catalog.error} retry={catalog.reload} />
            {catalog.loading && !catalog.data ? (
              <Loading />
            ) : catalog.error && !catalog.data?.length ? null : catalog.data?.length ? (
              catalog.data.map((model) => (
                <div className="list-row" key={model.id}>
                  <div className="list-icon">
                    <HardDrive />
                  </div>
                  <div className="grow">
                    <div className="row-title">{model.name}</div>
                    <p className="row-subtitle">
                      {model.description || model.engine || model.id}
                      {model.sizeBytes
                        ? ` · ${(model.sizeBytes / 1024 ** 3).toFixed(2)} GB`
                        : ""}
                    </p>
                    {model.reason && (
                      <p className="field-hint">{model.reason}</p>
                    )}
                  </div>
                  {model.installed ? (
                    <>
                      <Badge tone="green">已安装</Badge>
                      <Button small onClick={() => configureModel(model)}>
                        创建语音服务
                      </Button>
                      <IconButton
                        icon={Trash2}
                        label={`移除模型${model.name}`}
                        danger
                        onClick={() => void removeModel(model)}
                      />
                    </>
                  ) : (
                    <Button
                      small
                      icon={Download}
                      disabled={
                        model.available === false || model.supported === false
                      }
                      busy={op.busy}
                      onClick={() => void install(model)}
                    >
                      {model.available === false || model.supported === false
                        ? "当前构建不支持"
                        : "下载模型"}
                    </Button>
                  )}
                </div>
              ))
            ) : (
              <p className="field-hint mt">
                当前没有可下载的本地模型。你仍可配置本机兼容服务或云端服务。
              </p>
            )}
            {app.tasks
              .filter(
                (task) =>
                  /model/i.test(task.kind) &&
                  ["queued", "running", "failed"].includes(task.status),
              )
              .map((task) => (
                <TaskCard key={task.id} task={task} />
              ))}
          </div>
        </Panel>
      </div>}
      {(editor || preset) && (
        <ProviderEditor
          original={editor && editor !== "new" ? editor : undefined}
          preset={preset || undefined}
          suggested={suggested}
          onClose={() => {
            setEditor(null);
            setPreset(null);
            setSuggested("");
          }}
        />
      )}
    </>
  );
}

function ProviderEditor({
  original,
  preset,
  suggested,
  onClose,
}: {
  original?: ProviderProfile;
  preset?: ProviderProfile;
  suggested: string;
  onClose: () => void;
}) {
  const app = useApp();
  const [baseProfile] = useState<ProviderProfile>(
    original ||
      preset || {
        id: crypto.randomUUID(),
        name: "",
        protocol: "openai-compatible",
        location: "cloud",
        capabilities: ["text"],
        enabled: true,
        defaults: [],
        baseUrl: "",
        model: "",
        language: "zh",
      },
  );
  const [templateId, setTemplateId] = useState(suggested);
  const template = providerPresets.find(p => p.id === templateId);
  const [initial] = useState(() => template ? presetProfile(template, baseProfile.id) : baseProfile);
  const [profile, setProfile] = useState(initial);
  const [appliedProfile, setAppliedProfile] = useState(initial);
  const matchingPreset = providerPresets.find(p => p.model && p.model === profile.model &&
    p.baseUrl === profile.baseUrl && (p.protocol || "openai-compatible") === profile.protocol);
  const selectableCapabilities = matchingPreset
    ? [...new Set([...matchingPreset.capabilities, ...profile.capabilities])]
    : template?.id === "ark" && profile.baseUrl === template.baseUrl
      ? capabilities.filter(cap => cap === "text" || cap === "vision")
      : protocolCapabilities[profile.protocol];
  const modelDocs = (matchingPreset || template)?.docs;
  const [apiKey, setApiKey] = useState("");
  const [clearCredential, setClearCredential] = useState(false);
  const [options, setOptions] = useState(
    profile.options ? JSON.stringify(profile.options, null, 2) : "",
  );
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const op = useOperation();
  const hasEdits = (baseline: ProviderProfile) =>
    JSON.stringify(profile) !== JSON.stringify(baseline) ||
    !!apiKey ||
    clearCredential ||
    options !==
      (baseline.options ? JSON.stringify(baseline.options, null, 2) : "");
  const close = useGuardedClose(hasEdits(initial), onClose);
  const native = ["sherpa-onnx", "system-tts"].includes(profile.protocol);
  const setProtocol = (protocol: ProviderProtocol) => {
    const compatible = protocolCapabilities[protocol];
    const selected = profile.capabilities.filter(cap => compatible.includes(cap));
    const caps = selected.length ? selected : [compatible[0]];
    setTemplateId("");
    setProfile({
      ...profile,
      protocol,
      capabilities: caps,
      defaults: profile.defaults?.filter((cap) => caps.includes(cap)),
      location: ["sherpa-onnx", "system-tts", "ollama"].includes(protocol)
        ? "local"
        : profile.location,
      baseUrl:
        protocol === "ollama" && !profile.baseUrl
          ? "http://127.0.0.1:11434"
          : profile.baseUrl,
    });
  };
  const applyTemplate = async (id: string) => {
    if (hasEdits(appliedProfile) && !(await app.confirm({
      title: "切换服务商预设？",
      message: "切换会替换当前填写的设置，并清空这次输入的密钥。",
      cancelLabel: "继续编辑",
      confirmLabel: "切换预设",
      danger: true,
    }))) return;
    const next = providerPresets.find(p => p.id === id);
    const draft = next ? presetProfile(next, baseProfile.id) : baseProfile;
    setAppliedProfile(draft);
    setTemplateId(id);
    setProfile(draft);
    setOptions(draft.options ? JSON.stringify(draft.options, null, 2) : "");
    setModels([]);
    setApiKey("");
    setClearCredential(false);
  };
  const save = async () => {
    const result = await op.run(async () => {
      if (template && !profile.model?.trim()) throw new Error("请填写服务商提供的模型 ID 或推理接入点 ID。");
      if (template && profile.location === "cloud" && !apiKey.trim()) throw new Error("请填写此服务的 API 密钥。");
      if (!profile.name.trim()) throw new Error("请为服务起一个名称。");
      if (!profile.capabilities.length) throw new Error("请至少选择一项能力。");
      if (!native && !profile.baseUrl?.trim())
        throw new Error("请填写服务地址。");
      let extra: Record<string, unknown> | undefined;
      if (options.trim()) {
        try {
          const parsed = JSON.parse(options);
          if (typeof parsed !== "object" || !parsed || Array.isArray(parsed))
            throw new Error();
          extra = parsed;
        } catch {
          throw new Error("高级配置应为有效的 JSON 对象。");
        }
      }
      return request("providers.save", {
        profile: { ...profile, name: profile.name.trim(), options: extra },
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        ...(clearCredential ? { clearCredential: true } : {}),
      });
    }, "模型服务已保存");
    if (result) {
      app.refresh();
      onClose();
    }
  };
  const discover = async () => {
    if (!original) return;
    const result = await op.run(() =>
      request<{ models: string[] }>("providers.models", { id: original.id }),
    );
    if (result) {
      setModels(result.models);
      if (!result.models.length)
        app.toast("服务未返回可选模型，可手动填写模型 ID。");
    }
  };
  return (
    <Dialog
      title={original ? "编辑模型服务" : "添加模型服务"}
      subtitle="为不同任务选择合适的服务；密钥仅保存在当前设备。"
      wide
      onClose={() => void close()}
      busy={op.busy}
      footer={
        <>
          <Button onClick={() => void close()}>取消</Button>
          <Button
            tone="primary"
            icon={Save}
            busy={op.busy}
            onClick={() => void save()}
          >
            保存服务
          </Button>
        </>
      }
    >
      <div className="form-grid">
        {!original && !preset && (
          <Field label="服务商预设" className="full" hint={template?.hint || "预设会填入服务地址、模型和对应能力。"}>
            <select value={templateId} onChange={e => void applyTemplate(e.target.value)}>
              <option value="">自定义服务</option>
              {providerPresets.map(p => <option key={p.id} value={p.id}>
                {p.name} · {p.capabilities.map(c => capabilityLabels[c]).join("、")}
              </option>)}
            </select>
          </Field>
        )}
        <Field label="服务名称" className="full">
          <input
            aria-label="服务名称"
            value={profile.name}
            onChange={(e) => setProfile({ ...profile, name: e.target.value })}
            placeholder="例如：课堂记录整理、本机语音转写"
          />
        </Field>
        <Field label="运行位置">
          <select
            value={profile.location}
            onChange={(e) =>
              setProfile({
                ...profile,
                location: e.target.value as "local" | "cloud",
              })
            }
            disabled={native}
          >
            <option value="local">本地</option>
            <option value="cloud">云端</option>
          </select>
        </Field>
        <Field label="接口协议">
          <select
            value={profile.protocol}
            onChange={(e) => setProtocol(e.target.value as ProviderProtocol)}
          >
            {Object.entries(protocolNames).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <div className="field full">
          <div className="toolbar">
            <span className="field-label">支持的能力</span>
            {modelDocs && <Button small tone="ghost" onClick={() => void op.run(() => bridge().openExternal(modelDocs))}>官方模型说明</Button>}
          </div>
          <div className="pills" role="group" aria-label="支持的能力">
            {selectableCapabilities.map((capability) => (
              <label className="checkbox-label pill" key={capability}>
                <input
                  type="checkbox"
                  checked={profile.capabilities.includes(capability)}
                  onChange={(e) =>
                    setProfile({
                      ...profile,
                      capabilities: e.target.checked
                        ? [...profile.capabilities, capability]
                        : profile.capabilities.filter(
                            (item) => item !== capability,
                          ),
                      defaults: e.target.checked
                        ? profile.defaults
                        : profile.defaults?.filter(
                            (item) => item !== capability,
                          ),
                    })
                  }
                />
                {capabilityLabels[capability]}
              </label>
            ))}
          </div>
        </div>
        <div className="field full">
          <span className="field-label">设为默认服务</span>
          <div className="pills">
            {profile.capabilities.map((capability) => (
              <label className="checkbox-label pill" key={capability}>
                <input
                  type="checkbox"
                  checked={profile.defaults?.includes(capability) || false}
                  onChange={(e) =>
                    setProfile({
                      ...profile,
                      defaults: e.target.checked
                        ? [...(profile.defaults || []), capability]
                        : profile.defaults?.filter(
                            (item) => item !== capability,
                          ),
                    })
                  }
                />
                {capabilityLabels[capability]}
              </label>
            ))}
          </div>
        </div>
        {!native && (
          <Field
            label="服务地址"
            className="full"
            hint="填写服务商提供的兼容地址，或本机服务地址。"
          >
            <input
              aria-label="服务地址"
              type="url"
              value={profile.baseUrl || ""}
              onChange={(e) =>
                setProfile({ ...profile, baseUrl: e.target.value })
              }
              placeholder={
                profile.protocol === "ollama"
                  ? "http://127.0.0.1:11434"
                  : "https://your-provider.example/v1"
              }
            />
          </Field>
        )}
        {profile.protocol !== "system-tts" && (
          <Field
            label={
              profile.protocol === "sherpa-onnx" ? "本地模型引擎" : "模型 ID"
            }
            className="full"
          >
            <div className="row">
              <input
                aria-label="模型 ID"
                list="provider-models"
                value={profile.model || ""}
                onChange={(e) =>
                  setProfile({ ...profile, model: e.target.value })
                }
                placeholder={
                  profile.protocol === "sherpa-onnx"
                    ? "sense_voice / zipformer / funasr_nano"
                    : "服务商提供的模型名称"
                }
              />
              <datalist id="provider-models">
                {models.map((model) => (
                  <option value={model} key={model} />
                ))}
              </datalist>
              {original && !native && (
                <Button small busy={op.busy} onClick={() => void discover()}>
                  读取模型列表
                </Button>
              )}
            </div>
          </Field>
        )}
        {profile.protocol === "sherpa-onnx" && (
          <Field
            label="本地模型路径"
            className="full"
            hint="从下方本地模型目录安装后创建服务，会自动填入完整路径。"
          >
            <input
              value={profile.modelPath || ""}
              onChange={(e) =>
                setProfile({ ...profile, modelPath: e.target.value })
              }
              placeholder="模型文件所在目录"
            />
          </Field>
        )}
        {!native && (
          <Field
            label="API 密钥"
            className="full"
            hint={
              original?.hasCredential
                ? "已有密钥。留空保留原密钥，输入新密钥将替换。"
                : template && profile.location === "cloud"
                  ? "请填写" + template.name + "对应账户的 API Key，密钥仅保存在本机。"
                  : "使用自己的服务账户；本机无鉴权服务可以留空。"
            }
          >
            <input
              aria-label="API 密钥"
              type="password"
              autoComplete="new-password"
              value={apiKey}
              onChange={(e) => {
                setApiKey(e.target.value);
                setClearCredential(false);
              }}
              placeholder={
                original?.hasCredential ? "已保存 · 留空不更改" : "填写 API Key"
              }
            />
          </Field>
        )}
        {original?.hasCredential && (
          <label className="checkbox-label full">
            <input
              type="checkbox"
              checked={clearCredential}
              onChange={(e) => {
                setClearCredential(e.target.checked);
                if (e.target.checked) setApiKey("");
              }}
            />
            清除本机已保存的密钥
          </label>
        )}
        {profile.capabilities.includes("tts") && (
          <Field label="声音 / Voice ID">
            <input
              value={profile.voice || ""}
              onChange={(e) =>
                setProfile({ ...profile, voice: e.target.value })
              }
              placeholder="使用服务默认声音"
            />
          </Field>
        )}
        <Field label="语言">
          <input
            value={profile.language || ""}
            onChange={(e) =>
              setProfile({ ...profile, language: e.target.value })
            }
            placeholder="zh / auto"
          />
        </Field>
        <label className="checkbox-label full">
          <input
            type="checkbox"
            checked={profile.enabled}
            onChange={(e) =>
              setProfile({ ...profile, enabled: e.target.checked })
            }
          />
          启用此服务
        </label>
      </div>
      <Button
        className="mt"
        small
        tone="ghost"
        icon={Settings2}
        onClick={() => setShowAdvanced(!showAdvanced)}
      >
        {showAdvanced ? "收起高级配置" : "高级协议配置"}
      </Button>
      {showAdvanced && (
        <Field
          label="附加参数 JSON"
          hint={profile.protocol === "doubao"
            ? "resourceId 为已开通的语音资源 ID。旧版双凭据模式请设置 authMode 为 legacy，并在 API 密钥栏填写含 appId 和 accessToken 的 JSON。"
            : "例如 maxTokens 控制输出长度，useModelTemperature 设为 true 可沿用模型的采样温度。"}
        >
          <textarea
            className="mt-sm"
            value={options}
            onChange={(e) => setOptions(e.target.value)}
            placeholder={'{\n  "resourceId": "服务商提供的资源标识"\n}'}
            style={{ fontFamily: "monospace" }}
          />
        </Field>
      )}
      <InlineError error={op.error} />
    </Dialog>
  );
}

function copyFromClick(text: string) {
  let written = false;
  function write(event: ClipboardEvent) {
    if (!event.clipboardData) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", text);
    written = true;
  }
  document.addEventListener("copy", write, { once: true });
  try {
    // Electron permits a user-initiated copy even with async clipboard access restricted.
    return document.execCommand?.("copy") && written;
  } finally {
    document.removeEventListener("copy", write);
  }
}

function CopyPhoneConnection({ endpoint, prefix }: { endpoint: string; prefix?: string }) {
  const { toast } = useApp();
  const [manualCopy, setManualCopy] = useState("");
  async function copy() {
    let text: string;
    try {
      text = createWebDavHandoff({ endpoint, prefix });
    } catch {
      toast("无法生成手机连接信息，请检查 WebDAV 地址和同步目录。", "error");
      return;
    }
    try {
      if (!copyFromClick(text)) await navigator.clipboard.writeText(text);
      setManualCopy("");
      toast("手机连接信息已复制");
    } catch {
      setManualCopy(text);
    }
  }
  return <div className="mt">
    <Button small tone="ghost" onClick={copy}>复制手机连接信息</Button>
    <p className="field-hint">将连接信息传到自己的手机，长按 WebDAV 地址栏粘贴。连接信息只含地址和同步目录，用户名、密码和加密口令请另行填写。</p>
    {manualCopy && <Field label="手动复制手机连接信息" hint="系统剪贴板不可用，请选中下方完整内容并复制。">
      <textarea readOnly rows={3} value={manualCopy} onFocus={e => e.currentTarget.select()} />
    </Field>}
  </div>;
}

function SyncSettings() {
  const app = useApp();
  type ConfigStatus = SyncStatus & {
    config?: Partial<SyncConfig> & { hasCredential?: boolean; hasPassphrase?: boolean };
  };
  const status = useResource<ConfigStatus>("sync-settings", () => request("sync.status"));
  const conflicts = useResource<SyncConflict[]>("sync-conflicts", () =>
    request("sync.conflicts"),
  );
  const [config, setConfig] = useState<SyncConfig>({
    enabled: false,
    backend: "webdav",
    endpoint: "",
    syncAttachments: true,
  });
  const [baseline, setBaseline] = useState("");
  const [secrets, setSecrets] = useState({
    password: "",
    secretAccessKey: "",
    passphrase: "",
    accessKeyId: "",
  });
  const [clearSecrets, setClearSecrets] = useState({
    password: false,
    secretAccessKey: false,
    passphrase: false,
    accessKeyId: false,
  });
  const [showSecrets, setShowSecrets] = useState(false);
  const [editPaused, setEditPaused] = useState(false);
  const [conflict, setConflict] = useState<SyncConflict | null>(null);
  const [loaded, setLoaded] = useState(false);
  const op = useOperation();
  useEffect(() => {
    if (status.data && !loaded) {
      const {
        password: _password,
        secretAccessKey: _secret,
        passphrase: _passphrase,
        accessKeyId: _accessKeyId,
        hasPassphrase: _hasPassphrase,
        hasCredential: _hasCredential,
        ...safe
      } = status.data.config || {};
      const initial: SyncConfig = {
        enabled: status.data.enabled,
        backend: "webdav",
        endpoint: "",
        syncAttachments: true,
        ...safe,
      };
      setConfig(initial);
      setBaseline(JSON.stringify(initial));
      setLoaded(true);
    }
  }, [status.data, loaded]);
  const dirty =
    loaded &&
    (JSON.stringify(config) !== baseline ||
      Object.values(secrets).some(Boolean) ||
      Object.values(clearSecrets).some(Boolean));
  useDirty(dirty);
  const showConnection = config.enabled || editPaused;
  const credentialFields = config.backend === "webdav" ? ["password", "passphrase"] as const :
    ["accessKeyId", "secretAccessKey", "passphrase"] as const;
  const runSync = async () => {
    const result = await op.run(() => request<SyncStatus>("sync.run"));
    if (!result) return;
    app.refresh();
    if (result.status === "error") app.toast(result.error || "同步未完成，本机记录已保留。", "error");
    else app.toast(syncStatusLabel(result));
  };
  const save = async () => {
    if (
      clearSecrets.passphrase &&
      !(await app.confirm({
        title: "清除同步加密口令？",
        message:
          "已有远端加密内容仍需要原口令才能读取。请确认你已另行保存口令。",
        confirmLabel: "清除本机口令",
        danger: true,
      }))
    )
      return;
    const result = await op.run(async () => {
      if (config.enabled && !config.endpoint.trim())
        throw new Error("请填写远端存储地址。");
      if (config.enabled && config.backend === "s3" && !config.bucket?.trim())
        throw new Error("请填写 S3 存储桶名称。");
      const payload: SyncConfig = { ...config };
      for (const key of credentialFields) {
        if (clearSecrets[key]) payload[key] = "";
        else if (secrets[key]) payload[key] = secrets[key];
      }
      return request<SyncStatus>("sync.configure", { config: payload });
    }, config.enabled ? "连接设置已保存，电脑将自动同步。" : "同步设置已保存");
    if (result) {
      setBaseline(JSON.stringify(config));
      setSecrets({
        password: "",
        secretAccessKey: "",
        passphrase: "",
        accessKeyId: "",
      });
      setClearSecrets({
        password: false,
        secretAccessKey: false,
        passphrase: false,
        accessKeyId: false,
      });
      app.refresh();
    }
  };
  if (!loaded) return status.error
    ? <InlineError error={status.error} retry={status.reload} />
    : <Loading label="正在读取同步设置…" />;
  const busy = op.busy || status.data?.status === "syncing";
  const savedConfig = status.data?.config;
  const sameLogin = config.backend === savedConfig?.backend && config.endpoint === savedConfig.endpoint &&
    (config.backend !== "webdav" || config.username === savedConfig.username);
  const hasCredential = sameLogin && savedConfig?.hasCredential;
  return (
    <div className="stack">
      <Panel padded>
        <div className="row between">
          <div>
            <h2>连接自己的手机与教师电脑</h2>
            <p className="subtle mt-sm">
              {status.data?.enabled
                ? "手机与电脑使用同一存储地址和目录。手机打开 App、电脑运行 ClassMemo 时，各自联网同步。"
                : "记录先保存在本机。想在手机和电脑上查看同一份记录，可以连接自己的同步空间。"}
            </p>
          </div>
          <Cloud size={29} color="var(--muted)" />
        </div>
        {status.data?.enabled && !status.error && <div className="metadata-grid mt">
          <div className="metadata-item">
            <span>同步状态</span>
            <strong style={{ fontSize: 15 }}>
              {syncStatusLabel(status.data)}
            </strong>
          </div>
          <div className="metadata-item">
            <span>等待同步</span>
            <strong>{status.data?.enabled ? status.data.pending : "—"}</strong>
          </div>
          <div className="metadata-item">
            <span>上次同步</span>
            <strong style={{ fontSize: 13 }}>
              {status.data?.lastSyncedAt
                ? displayDate(status.data.lastSyncedAt, true)
                : "尚未同步"}
            </strong>
          </div>
        </div>}
        {status.data?.enabled && !status.error && <p className="field-hint mt-sm">
          {status.data.config?.syncAttachments === false
            ? "此电脑只同步记录。要查看手机原图，请在两端开启附件同步。"
            : "上次同步指这台电脑与存储空间交换数据。手机收到记录的时间取决于它何时联网同步。"}
        </p>}
        {!dirty && config.enabled && config.backend === "webdav" && config.endpoint && (
          <CopyPhoneConnection endpoint={config.endpoint} prefix={config.prefix} />
        )}
        <InlineError error={status.error} retry={status.reload} />
        <InlineError error={!status.error && status.data?.enabled ? status.data.error : undefined} />
      </Panel>
      <Panel title="同步连接">
        <fieldset className="panel-body" style={{border: 0, margin: 0, minWidth: 0}} disabled={busy}>
          <div className="form-grid">
            <label className="checkbox-label full">
              <input
                type="checkbox"
                checked={config.enabled}
                onChange={(e) => {
                  if (!e.target.checked) setEditPaused(dirty);
                  setConfig({ ...config, enabled: e.target.checked });
                }}
              />
              启用多设备同步
            </label>
            {!config.enabled && !!savedConfig?.endpoint && <Button small tone="ghost" aria-expanded={editPaused}
              onClick={() => setEditPaused(!editPaused)}>{editPaused ? "收起连接设置" : "编辑已保存的连接"}</Button>}
            {showConnection && <>
            <Field label="存储方式">
              <select
                value={config.backend}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    backend: e.target.value as SyncConfig["backend"],
                  })
                }
              >
                <option value="webdav">WebDAV</option>
                <option value="s3">S3 兼容存储</option>
              </select>
            </Field>
            <Field label="远端地址" className="full" hint="填写存储服务提供的 HTTPS 地址。">
              <input
                type="url"
                value={config.endpoint}
                onChange={(e) =>
                  setConfig({ ...config, endpoint: e.target.value })
                }
                placeholder={
                  config.backend === "webdav"
                    ? "https://storage.example/dav/"
                    : "https://s3.example.com"
                }
              />
            </Field>
            {config.backend === "webdav" ? (
              <>
                <Field label="用户名">
                  <input
                    autoComplete="off"
                    value={config.username || ""}
                    onChange={(e) =>
                      setConfig({ ...config, username: e.target.value })
                    }
                  />
                </Field>
                <Field label="访问密码" hint="更换服务器或账号时，请使用对应的密码。">
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={secrets.password}
                    onChange={(e) =>
                      setSecrets({ ...secrets, password: e.target.value })
                    }
                    placeholder={hasCredential ? "此连接已有密码，留空保留" : "填写服务商提供的密码"}
                  />
                </Field>
              </>
            ) : (
              <>
                <Field label="Bucket 存储桶">
                  <input
                    value={config.bucket || ""}
                    onChange={(e) =>
                      setConfig({ ...config, bucket: e.target.value })
                    }
                  />
                </Field>
                <Field label="Access Key ID">
                  <input
                    autoComplete="off"
                    value={secrets.accessKeyId}
                    onChange={(e) =>
                      setSecrets({ ...secrets, accessKeyId: e.target.value })
                    }
                    placeholder={hasCredential ? "此连接已有凭据，留空保留" : "填写 S3 访问 ID"}
                  />
                </Field>
                <Field label="Secret Access Key" hint="使用此存储账号的密钥。">
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={secrets.secretAccessKey}
                    onChange={(e) =>
                      setSecrets({
                        ...secrets,
                        secretAccessKey: e.target.value,
                      })
                    }
                    placeholder={hasCredential ? "此连接已有凭据，留空保留" : "填写 S3 访问密钥"}
                  />
                </Field>
              </>
            )}
            <Field
              label="同步加密口令"
              className="full"
              hint="各设备填写相同口令。首次连接时留空，远端记录与附件将不加密。已有口令可留空保留。"
            >
              <input
                type="password"
                autoComplete="new-password"
                value={secrets.passphrase}
                onChange={(e) =>
                  setSecrets({ ...secrets, passphrase: e.target.value })
                }
                placeholder="设置或更新同步加密口令"
              />
            </Field>
            <label className="checkbox-label full">
              <input
                type="checkbox"
                checked={config.syncAttachments !== false}
                onChange={(e) =>
                  setConfig({ ...config, syncAttachments: e.target.checked })
                }
              />
              同步录音、图片和原始文档附件
            </label>
            <details className="full">
              <summary>{config.backend === "s3" ? "同步目录与存储区域" : "同步目录"}</summary>
              <div className="form-grid mt-sm">
                <Field label="同步目录" hint="手机和电脑需填写同一目录。">
                  <input value={config.prefix || ""} onChange={e => setConfig({...config, prefix: e.target.value})}
                    placeholder="留空使用存储根目录" />
                </Field>
                {config.backend === "s3" && <Field label="Region 区域">
                  <input value={config.region || ""} onChange={e => setConfig({...config, region: e.target.value})}
                    placeholder="us-east-1" />
                </Field>}
              </div>
            </details>
            </>}
          </div>
          {showConnection && !!savedConfig?.endpoint && <Button
            className="mt-sm"
            small
            tone="ghost"
            onClick={() => setShowSecrets(!showSecrets)}
          >
            {showSecrets ? "收起凭据管理" : "管理已保存凭据"}
          </Button>}
          {showConnection && showSecrets && (
            <div className="form-stack mt-sm">
              {credentialFields.map((key) => (
                <label className="checkbox-label" key={key}>
                  <input
                    type="checkbox"
                    checked={clearSecrets[key]}
                    onChange={(e) =>
                      setClearSecrets({
                        ...clearSecrets,
                        [key]: e.target.checked,
                      })
                    }
                  />
                  清除已保存的
                  {key === "password"
                    ? " WebDAV 密码"
                    : key === "secretAccessKey"
                      ? " S3 密钥"
                      : key === "accessKeyId"
                        ? " S3 访问 ID"
                        : "同步加密口令"}
                </label>
              ))}
            </div>
          )}
          <InlineError error={op.error} />
          {(dirty || status.data?.enabled) && <div className="row between mt">
            <span className="save-hint">
              {dirty ? "有未保存的修改" : ""}
            </span>
            <div className="button-group">
              {!dirty && status.data?.enabled && <Button
                icon={RefreshCw}
                busy={busy}
                onClick={() => void runSync()}
              >
                {status.data.status === "error" ? "重试同步" : "立即同步"}
              </Button>}
              {dirty && <Button
                tone="primary"
                icon={Save}
                busy={op.busy}
                onClick={() => void save()}
              >
                {config.enabled ? "保存并同步" : "保存同步设置"}
              </Button>}
            </div>
          </div>}
        </fieldset>
      </Panel>
      {(!!conflicts.data?.length || !!conflicts.error) && <Panel
        title="需要确认的冲突"
        action={
          conflicts.data?.length ? <Badge tone="orange">{conflicts.data.length} 项</Badge> : undefined
        }
      >
        <div className="panel-body">
          <InlineError error={conflicts.error} retry={conflicts.reload} />
          {conflicts.data?.length ? (
            conflicts.data.map((item) => (
              <div className="list-row" key={item.id}>
                <div className="list-icon">
                  <RefreshCw />
                </div>
                <div className="grow">
                  <div className="row-title">
                    {kindLabels[item.local.kind]} ·{" "}
                    {String(
                      item.local.data.title ||
                        item.local.data.name ||
                        item.local.data.content ||
                        item.local.data.text ||
                        "并行修改",
                    ).slice(0, 45)}
                  </div>
                  <p className="row-subtitle">
                    发现于 {displayDate(item.createdAt, true)} ·
                    两个版本都已保留
                  </p>
                </div>
                <Button small onClick={() => setConflict(item)}>
                  比较与处理
                </Button>
              </div>
            ))
          ) : null}
        </div>
      </Panel>}
      {conflict && (
        <ConflictDialog conflict={conflict} onClose={() => { setConflict(null); conflicts.reload(); }} />
      )}
    </div>
  );
}

function ConflictDialog({
  conflict,
  onClose,
}: {
  conflict: SyncConflict;
  onClose: () => void;
}) {
  const app = useApp();
  const [merge, setMerge] = useState(false);
  const [json, setJson] = useState(
    JSON.stringify(conflict.local.data, null, 2),
  );
  const op = useOperation();
  const hasMergeDraft = json !== JSON.stringify(conflict.local.data, null, 2);
  const close = useGuardedClose(hasMergeDraft, onClose);
  const resolve = async (choice: "local" | "remote", custom = false) => {
    if (!custom && hasMergeDraft && !(await app.confirm({
      title: "放弃手动合并的修改？",
      message: "采用所选版本后，这次手动编辑的内容将被替换。",
      cancelLabel: "继续编辑",
      confirmLabel: "采用所选版本",
      danger: true,
    }))) return;
    const result = await op.run(async () => {
      let data;
      if (custom) {
        try {
          data = JSON.parse(json);
          if (!data || typeof data !== "object" || Array.isArray(data))
            throw new Error();
        } catch {
          throw new Error("合并内容需要是有效的 JSON 对象。");
        }
      }
      return request("sync.resolve", {
        id: conflict.id,
        expectedChangeId: conflict.local.changeId,
        choice,
        ...(custom ? { data } : {}),
      });
    }, "冲突已处理，新版本已保存在本地");
    if (result) {
      app.refresh();
      onClose();
    }
  };
  const describe = (entity: Entity) =>
    Object.entries(entity.data)
      .filter(([, value]) => value !== null && value !== undefined)
      .map(
        ([key, value]) =>
          `${({ name: "名称", title: "标题", text: "原始记录", content: "内容", summary: "观察", stem: "题干", answer: "答案", note: "备注", score: "得分", done: "已完成", status: "状态" } as Record<string, string>)[key] || key}：${typeof value === "object" ? JSON.stringify(value) : String(value)}`,
      )
      .join("\n");
  return (
    <Dialog
      title="比较冲突版本"
      subtitle="选择要保留的版本，或在高级编辑中合并需要的字段。"
      wide
      onClose={() => void close()}
      busy={op.busy}
      footer={
        <>
          <Button onClick={() => void close()}>稍后处理</Button>
          <Button onClick={() => setMerge(!merge)}>{merge ? "收起手动合并" : "手动合并（高级）"}</Button>
          {merge && (
            <Button
              tone="primary"
              busy={op.busy}
              onClick={() => void resolve("local", true)}
            >
              保存合并版本
            </Button>
          )}
        </>
      }
    >
      <div className="conflict-grid">
        {(["local", "remote"] as const).map((choice) => (
          <div className="conflict-version" key={choice}>
            <div className="row between">
              <h3>{choice === "local" ? "本机版本" : "其他设备版本"}</h3>
              <Badge>修订 {conflict[choice].revision}</Badge>
            </div>
            <p className="field-hint">
              {displayDate(conflict[choice].updatedAt, true)}
            </p>
            {conflict[choice].deletedAt && (
              <Badge tone="red">此版本已删除</Badge>
            )}
            <pre>{describe(conflict[choice])}</pre>
            <Button
              small
              tone={choice === "local" ? "soft" : "default"}
              busy={op.busy}
              onClick={() => void resolve(choice)}
            >
              使用{choice === "local" ? "本机" : "其他设备"}版本
            </Button>
          </div>
        ))}
      </div>
      {merge && (
        <Field
          label="合并后的数据 JSON"
          hint="保留需要的字段；保存时会校验对应数据类型。"
        >
          <textarea
            className="mt"
            value={json}
            onChange={(e) => setJson(e.target.value)}
            style={{ minHeight: 230, fontFamily: "monospace", fontSize: 11 }}
          />
        </Field>
      )}
      <InlineError error={op.error} />
    </Dialog>
  );
}

function DataSettings() {
  const app = useApp();
  const op = useOperation();
  const [recycle, setRecycle] = useState(false);
  const [page, setPage] = useState(0);
  const [trashKind, setTrashKind] = useState<Entity["kind"]>("record");
  const trash = useResource<ListResultLike>(
    `trash:${trashKind}:${page}:${recycle}`,
    () =>
      recycle
        ? request("entity.list", {
            kind: trashKind,
            includeDeleted: true,
            filters: { deleted: true },
            limit: 20,
            offset: page * 20,
          })
        : Promise.resolve({ items: [], total: 0 }),
  );
  const backup = async () => {
    const result = await op.run(() =>
      request<{ cancelled?: boolean; path?: string }>("workspace.backup"),
    );
    if (result && !result.cancelled) app.toast("本地备份已保存");
  };
  const legacy = async () => {
    await op.run(() => bridge().pickFiles("legacy"));
  };
  const demo = async (remove: boolean) => {
    if (
      !(await app.confirm({
        title: remove ? "移除示例数据？" : "添加示例数据？",
        message: remove
          ? "移除通过示例功能创建的班级、学生与教学材料，个人数据继续保留。"
          : "添加示例班级、学生、课堂记录和习题。你可以随时在这里移除。",
        confirmLabel: remove ? "移除示例" : "添加示例",
        danger: remove,
      }))
    )
      return;
    if (
      await op.run(
        () => request("workspace.demo", { remove }),
        remove ? "示例数据已移除" : "示例数据已添加",
      )
    )
      app.refresh();
  };
  const restore = async (item: Entity) => {
    if (
      await op.run(
        () =>
          request("entity.restore", {
            id: item.id,
            expectedRevision: item.revision,
          }),
        "内容已恢复",
      )
    )
      app.refresh();
  };
  return (
    <div className="stack">
      <Panel padded>
        <h2>本地数据概况</h2>
        <p className="subtle mt-sm">
          业务记录保存在本机；备份和迁移不会要求配置模型服务。
        </p>
        <div className="metadata-grid mt">
          {(
            [
              "student",
              "record",
              "question",
              "paper",
              "lesson",
              "assessment",
            ] as const
          ).map((kind) => (
            <div className="metadata-item" key={kind}>
              <span>{kindLabels[kind]}</span>
              <strong>{app.summary?.counts[kind] ?? "—"}</strong>
            </div>
          ))}
        </div>
      </Panel>
      <div className="settings-grid">
        <Panel padded>
          <div className="row">
            <div className="provider-icon">
              <Database />
            </div>
            <div>
              <h3>保存本地备份</h3>
              <p className="field-hint">选择一个安全的位置保留工作空间副本。</p>
            </div>
          </div>
          <p className="subtle tiny mt">
            使用系统保存窗口选择位置，已有文件不会被静默覆盖。
          </p>
          <Button
            className="mt"
            icon={ArrowDownToLine}
            busy={op.busy}
            onClick={() => void backup()}
          >
            导出备份
          </Button>
        </Panel>
        <Panel padded>
          <div className="row">
            <div className="provider-icon">
              <FileInput />
            </div>
            <div>
              <h3>导入旧版数据</h3>
              <p className="field-hint">将旧 ClassMemo 数据带入新的工作台。</p>
            </div>
          </div>
          <p className="subtle tiny mt">
            旧 SQLite
            文件只读访问；重复导入会复用已有映射，不重复创建同一份历史内容。
          </p>
          <Button
            className="mt"
            icon={FileInput}
            busy={op.busy}
            onClick={() => void legacy()}
          >
            选择旧版数据库
          </Button>
        </Panel>
      </div>
      <InlineError error={op.error} />
      {app.legacyImport && <Panel title="最近一次旧版导入"><div className="panel-body"><LegacyImportReport result={app.legacyImport} /></div></Panel>}
      <Panel title="示例工作空间">
        <div className="panel-body">
          <p className="subtle">
            用示例了解班级、课堂记录、学生档案和组卷流程。
          </p>
          <div className="button-group mt">
            <Button
              icon={Sparkles}
              busy={op.busy}
              onClick={() => void demo(false)}
            >
              添加示例数据
            </Button>
            <Button
              tone="ghost"
              icon={Trash2}
              busy={op.busy}
              onClick={() => void demo(true)}
            >
              移除示例数据
            </Button>
          </div>
        </div>
      </Panel>
      <Panel
        title="回收站"
        action={
          <Button
            small
            icon={ArchiveRestore}
            onClick={() => setRecycle(!recycle)}
          >
            {recycle ? "收起" : "查看已删除内容"}
          </Button>
        }
      >
        {recycle && (
          <div className="panel-body">
            <div className="toolbar">
              <select
                aria-label="回收站数据类型"
                style={{ maxWidth: 200 }}
                value={trashKind}
                onChange={(e) => {
                  setTrashKind(e.target.value as Entity["kind"]);
                  setPage(0);
                }}
              >
                {Object.entries(kindLabels).map(([kind, label]) => (
                  <option key={kind} value={kind}>
                    {label}
                  </option>
                ))}
              </select>
              <span className="subtle tiny">恢复后会重新出现在相应页面。</span>
            </div>
            <InlineError error={trash.error} />
            {trash.data?.items.length ? (
              trash.data.items.map((item) => (
                <div className="list-row" key={item.id}>
                  <Trash2 size={16} color="var(--muted)" />
                  <div className="grow">
                    <p className="row-title">
                      {String(
                        item.data.name ||
                          item.data.title ||
                          item.data.stem ||
                          item.data.content ||
                          item.data.summary ||
                          item.data.text ||
                          kindLabels[item.kind],
                      ).slice(0, 70)}
                    </p>
                    <p className="row-subtitle">
                      删除于{" "}
                      {displayDate(item.deletedAt || item.updatedAt, true)}
                    </p>
                  </div>
                  <Button
                    small
                    icon={ArchiveRestore}
                    busy={op.busy}
                    onClick={() => void restore(item)}
                  >
                    恢复
                  </Button>
                </div>
              ))
            ) : (
              <EmptyState
                compact
                icon={ArchiveRestore}
                title="这里没有已删除内容"
                description="删除的数据会保留标记，可在这里恢复。"
              />
            )}
            <Pagination
              page={page}
              total={trash.data?.total}
              pageSize={20}
              onChange={setPage}
            />
          </div>
        )}
      </Panel>
    </div>
  );
}
interface ListResultLike {
  items: Entity[];
  total: number;
}
