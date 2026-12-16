import { OrganizeTemplatesSheet } from "./OrganizeTemplates";
import { aiSettingsId, nameProtection, nameProtectionWrite } from "../models/privacy";
import { useEffect, useState } from "react";
import { Keyboard, Linking, Platform, Pressable, ScrollView, Text, View } from "react-native";
import Constants from "expo-constants";
import { applicationId, nativeApplicationVersion, nativeBuildVersion } from "expo-application";
import { mobileStoreUrl } from "../ui/mobile-release";
import * as Crypto from "expo-crypto";
import {
  Check,
  ChevronRight,
  Cloud,
  CloudCog,
  ClipboardList,
  HardDrive,
  type LucideIcon,
  Laptop,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  ListChecks,
  Square,
  Trash2,
  Volume2,
} from "lucide-react-native";
import { parseWebDavHandoff, syncStatusLabel } from "@classmemo/shared";
import type {
  Capability,
  Entity,
  ProviderProfile,
  ProviderProtocol,
  SyncConfig,
  SyncConflict,
  SyncStatus,
} from "@classmemo/shared";
import {
  Badge,
  Button,
  Card,
  Empty,
  ErrorNotice,
  IconButton,
  Info,
  Input,
  Loading,
  Select,
  Sheet,
  Toggle,
} from "../components/common";
import {
  formatDate,
  useCloseGuard,
  useMobile,
  useOperation,
  useResource,
} from "../ui/context";
import { useTheme } from "../ui/theme";
import { TasksSheet } from "./Records";

const capabilityNames: Record<Capability, string> = {
  asr: "语音转写",
  tts: "语音朗读",
  text: "文本理解",
  vision: "视觉识别",
};
const protocols: Record<ProviderProtocol, string> = {
  "openai-compatible": "OpenAI 兼容接口",
  ollama: "Ollama",
  anthropic: "Anthropic",
  doubao: "豆包",
  "sherpa-onnx": "手机本地语音引擎",
  "system-tts": "系统语音朗读",
};

function SettingsRow({ icon: Icon, title, detail, onPress }: { icon: LucideIcon; title: string; detail?: string; onPress: () => void }) {
  const { colors, ui } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress}
    style={({ pressed }) => [ui.item, { minHeight: 56, paddingVertical: 10, opacity: pressed ? 0.72 : 1 }]}>
    <Icon size={20} color={colors.blue} />
    <View style={ui.grow}><Text style={ui.text}>{title}</Text>
      {!!detail && <Text style={ui.small}>{detail}</Text>}
    </View>
    <ChevronRight size={17} color={colors.muted} />
  </Pressable>;
}

export function SettingsSheet() {
  const { ui } = useTheme();
  const app = useMobile();
  return (
    <Sheet title="设置" onClose={app.close}>
      <View>
        <Text style={ui.label}>设备与数据</Text>
        <SettingsRow icon={Cloud} title="多设备同步" detail={syncStatusLabel(app.sync)} onPress={() => app.open(<SyncSheet />)} />
        <SettingsRow icon={ListChecks} title="查看后台处理任务" onPress={() => app.open(<TasksSheet />)} />
        <SettingsRow icon={HardDrive} title="数据与版本" onPress={() => app.open(<DeviceInfoSheet />)} />
      </View>
      <View>
        <Text style={ui.label}>语音与整理</Text>
        <SettingsRow icon={CloudCog} title="模型与语音" detail={app.providers.some(p => p.enabled) ? undefined : "可选 · 文字记录和拍照可以离线使用"}
          onPress={() => app.open(<ProvidersSheet />)} />
        <SettingsRow icon={ClipboardList} title="AI 整理模板" onPress={() => app.open(<OrganizeTemplatesSheet />)} />
      </View>
    </Sheet>
  );
}

function DeviceInfoSheet() {
  const { ui } = useTheme();
  const app = useMobile();
  return <Sheet title="数据与版本" onClose={app.close}>
    <MobileRelease />
    <Card>
      <Text style={ui.heading}>数据与备份</Text>
      <Text style={ui.text}>记录先保存在本机。开启同步后，手机和教师电脑可以从同一存储空间读取数据。</Text>
      <Text style={ui.small}>完整备份和回收站在桌面工作台。模型密钥和本机路径仅保存在本设备。</Text>
    </Card>
  </Sheet>;
}

function MobileRelease() {
  const { ui } = useTheme();
  const op = useOperation();
  const config = Constants.expoConfig;
  const development = __DEV__;
  const store = !development && mobileStoreUrl(Platform.OS, Platform.OS === "ios"
    ? config?.ios?.appStoreUrl : config?.extra?.androidStoreUrl ?? config?.android?.playStoreUrl, applicationId);
  const version = nativeApplicationVersion || config?.version;
  const versionLabel = [version, nativeBuildVersion && `构建 ${nativeBuildVersion}`].filter(Boolean).join(" · ");
  return <Card>
    <Text style={ui.heading}>版本与更新</Text>
    <Text style={ui.text}>{[versionLabel, development && "开发版"].filter(Boolean).join(" · ") || "ClassMemo"}</Text>
    {store ? <Button onPress={() => void op.run(() => Linking.openURL(store))}>在应用商店查看更新</Button>
      : <Text style={ui.small}>{development ? "开发版通过重新构建更新。" : "请从原安装渠道获取新版本。"}</Text>}
    <ErrorNotice error={op.error} />
  </Card>;
}

function ProvidersSheet() {
  const { colors, ui } = useTheme();
  const app = useMobile();
  const [testResult, setTestResult] = useState<{
    id: string;
    ok: boolean;
    message: string;
  } | null>(null);
  const op = useOperation();
  const protection = useResource("ai-name-protection", () =>
    app.request<Entity | null>("entity.get", {id: aiSettingsId}),
  );
  const changeProtection = async (enabled: boolean) => {
    if (protection.data === undefined || op.busy || protection.loading) return;
    const write = nameProtectionWrite(protection.data, enabled);
    await op.run(() => app.request(write.method, write.params), "姓名保护设置已保存");
    protection.reload();
  };
  const remove = async (profile: ProviderProfile) => {
    if (
      !(await app.confirm({
        title: `移除“${profile.name}”？`,
        message: "会删除该服务配置与本机凭据，已有材料继续保留。",
        label: "移除服务",
        danger: true,
      }))
    )
      return;
    const result = await op.run(
      () => app.request("providers.delete", { id: profile.id }),
      "服务配置已移除",
    );
    if (result !== undefined) app.refresh();
  };
  return (
    <Sheet
      title="模型与语音"
      onClose={app.close}
      footer={
        <Button
          tone="primary"
          icon={Plus}
          onPress={() => app.open(<ProviderEditor />)}
        >
          添加模型服务
        </Button>
      }
    >
      <ErrorNotice error={op.error} />
      <Card>
        {protection.error ? <ErrorNotice error={protection.error} /> :
          protection.data === undefined ? <Loading /> :
            <Toggle label="发送前隐去学生姓名" value={nameProtection(protection.data)} onChange={changeProtection} />}
        <Text style={ui.small}>此设置随工作空间同步。开启后，发给模型的文字中，名单里的姓名和别名会换成代号，网络转写会过滤相关热词。图片和音频仍按原样发送，请先检查其中的个人信息。</Text>
      </Card>
      <Button onPress={() => app.open(<OrganizeTemplatesSheet />)}>AI 整理模板</Button>
      {app.providers.length ? (
        app.providers.map((profile) => (
          <Card key={profile.id}>
            <View style={ui.row}>
              {profile.location === "local" ? (
                <Laptop size={23} color={colors.blue} />
              ) : (
                <Cloud size={23} color={colors.blue} />
              )}
              <View style={ui.grow}>
                <Text style={ui.heading}>{profile.name}</Text>
                <Text style={[ui.small, { marginTop: 4 }]}>
                  {protocols[profile.protocol]} · {profile.model || "默认模型"}
                </Text>
              </View>
              <IconButton
                icon={Pencil}
                label="编辑模型服务"
                onPress={() => app.open(<ProviderEditor original={profile} />)}
              />
            </View>
            <View style={[ui.row, ui.wrap]}>
              {profile.capabilities.map((capability) => (
                <Badge
                  key={capability}
                  tone={
                    profile.defaults?.includes(capability) ? "blue" : "muted"
                  }
                >
                  {capabilityNames[capability] +
                    (profile.defaults?.includes(capability) ? " · 默认" : "")}
                </Badge>
              ))}
            </View>
            <View style={[ui.row, ui.between]}>
              <Badge tone={profile.enabled ? "green" : "muted"}>
                {profile.enabled ? "已启用" : "已停用"}
              </Badge>
              <View style={ui.row}>
                <Button
                  small
                  busy={op.busy}
                  onPress={async () => {
                    const result = await op.run(() =>
                      app.request<{ ok: boolean; message: string }>(
                        "providers.test",
                        { id: profile.id },
                      ),
                    );
                    if (result) setTestResult({ id: profile.id, ...result });
                  }}
                >
                  连接测试
                </Button>
                <IconButton
                  icon={Trash2}
                  label="移除此服务"
                  onPress={() => void remove(profile)}
                />
              </View>
            </View>
            {testResult?.id === profile.id && <Info>{testResult.message}</Info>}
            {profile.capabilities.includes("tts") && (
              <View style={ui.row}>
                <Button
                  small
                  icon={Volume2}
                  busy={op.busy}
                  onPress={async () => {
                    const result = await op.run(() =>
                      app.request<{ taskId?: string; playing?: boolean }>(
                        "tts.speak",
                        {
                          text: "你好，欢迎使用 ClassMemo。",
                          providerId: profile.id,
                        },
                      ),
                    );
                    if (result) {
                      app.refresh();
                      app.notify(
                        result.playing
                          ? "正在使用系统语音朗读"
                          : "语音已提交，可在处理任务中查看结果。",
                      );
                    }
                  }}
                >
                  试听语音
                </Button>
                <Button
                  small
                  icon={Square}
                  onPress={async () => {
                    await op.run(() => app.request("tts.stop"), "朗读已停止");
                  }}
                >
                  停止
                </Button>
              </View>
            )}
          </Card>
        ))
      ) : (
        <Empty
          icon={CloudCog}
          title="添加适合自己的模型服务"
          description="未配置服务时，仍然可以保存课堂原文、音频和习题。"
        />
      )}
      <Info>
        手机本地语音需要包含真实语音引擎的原生构建与模型文件；桌面的模型权重不会自动安装到手机。
      </Info>
    </Sheet>
  );
}

function ProviderEditor({ original }: { original?: ProviderProfile }) {
  const { ui } = useTheme();
  const app = useMobile();
  const [initial] = useState<ProviderProfile>(
    original || {
      id: Crypto.randomUUID(),
      name: "",
      location: "cloud",
      protocol: "openai-compatible",
      capabilities: ["text"],
      defaults: [],
      enabled: true,
      baseUrl: "",
      model: "",
      language: "zh",
    },
  );
  const [profile, setProfile] = useState(initial);
  const [key, setKey] = useState("");
  const [clear, setClear] = useState(false);
  const [options, setOptions] = useState(
    initial.options ? JSON.stringify(initial.options, null, 2) : "",
  );
  const [models, setModels] = useState<string[]>([]);
  const [advanced, setAdvanced] = useState(false);
  const close = useCloseGuard(
    JSON.stringify(profile) !== JSON.stringify(initial) ||
      !!key ||
      clear ||
      options !==
        (initial.options ? JSON.stringify(initial.options, null, 2) : ""),
  );
  const op = useOperation();
  const native = ["system-tts", "sherpa-onnx"].includes(profile.protocol);
  const changeProtocol = (protocol: ProviderProtocol) => {
    const capabilities: Capability[] =
      protocol === "system-tts"
        ? ["tts"]
        : protocol === "sherpa-onnx"
          ? (profile.capabilities.some(c=>c === "asr" || c === "tts")
              ? profile.capabilities.filter(c=>c === "asr" || c === "tts") : ["asr"])
          : protocol === "anthropic"
            ? profile.capabilities.some(
                (item) => item === "text" || item === "vision",
              )
              ? profile.capabilities.filter(
                  (item) => item === "text" || item === "vision",
                )
              : ["text"]
            : profile.capabilities;
    setProfile({
      ...profile,
      protocol,
      capabilities,
      defaults: profile.defaults?.filter((item) => capabilities.includes(item)),
      location: ["system-tts", "sherpa-onnx"].includes(protocol)
        ? "local"
        : profile.location,
    });
  };
  const save = async () => {
    const result = await op.run(async () => {
      if (!profile.name.trim()) throw new Error("请填写服务名称。");
      if (!profile.capabilities.length) throw new Error("请至少选择一项能力。");
      if (!native && !profile.baseUrl?.trim())
        throw new Error("请填写兼容服务地址。");
      let extra: Record<string, unknown> | undefined;
      if (options.trim()) {
        try {
          extra = JSON.parse(options);
          if (!extra || Array.isArray(extra) || typeof extra !== "object")
            throw new Error();
        } catch {
          throw new Error("附加配置应为有效的 JSON 对象。");
        }
      }
      return app.request("providers.save", {
        profile: { ...profile, options: extra },
        ...(key.trim() ? { apiKey: key.trim() } : {}),
        ...(clear ? { clearCredential: true } : {}),
      });
    }, "模型服务已保存");
    if (result) {
      app.refresh();
      app.close();
    }
  };
  return (
    <Sheet
      title={original ? "编辑模型服务" : "添加模型服务"}
      onClose={close}
      busy={op.busy}
      footer={
        <Button tone="primary" icon={Save} busy={op.busy} onPress={save}>
          保存服务配置
        </Button>
      }
    >
      <Input
        label="服务名称"
        value={profile.name}
        onChangeText={(name) => setProfile({ ...profile, name })}
        placeholder="例如：手机语音转写、课堂观察整理"
      />
      {!native && (
        <Select
          label="运行位置"
          value={profile.location}
          options={[
            { id: "local", label: "本地服务" },
            { id: "cloud", label: "云端服务" },
          ]}
          onChange={(location) =>
            setProfile({ ...profile, location: location as "local" | "cloud" })
          }
        />
      )}
      <Select
        label="接口协议"
        value={profile.protocol}
        options={Object.entries(protocols).map(([id, label]) => ({
          id,
          label,
        }))}
        onChange={(value) => changeProtocol(value as ProviderProtocol)}
      />
      <View>
        <Text style={ui.label}>支持的能力</Text>
        {(Object.keys(capabilityNames) as Capability[])
          .filter((capability) =>
            profile.protocol === "system-tts"
              ? capability === "tts"
              : profile.protocol === "sherpa-onnx"
                ? ["asr", "tts"].includes(capability)
                : profile.protocol === "anthropic"
                  ? ["text", "vision"].includes(capability)
                  : true,
          )
          .map((capability) => (
            <Toggle
              key={capability}
              label={capabilityNames[capability]}
              value={profile.capabilities.includes(capability)}
              onChange={(checked) =>
                setProfile({
                  ...profile,
                  capabilities: checked
                    ? [...profile.capabilities, capability]
                    : profile.capabilities.filter(
                        (item) => item !== capability,
                      ),
                  defaults: checked
                    ? profile.defaults
                    : profile.defaults?.filter((item) => item !== capability),
                })
              }
            />
          ))}
      </View>
      <View>
        <Text style={ui.label}>设为默认服务</Text>
        {profile.capabilities.map((capability) => (
          <Toggle
            key={capability}
            label={`默认${capabilityNames[capability]}`}
            value={profile.defaults?.includes(capability) || false}
            onChange={(checked) =>
              setProfile({
                ...profile,
                defaults: checked
                  ? [...(profile.defaults || []), capability]
                  : profile.defaults?.filter((item) => item !== capability),
              })
            }
          />
        ))}
      </View>
      {!native && (
        <Input
          label="服务地址"
          value={profile.baseUrl || ""}
          onChangeText={(baseUrl) => setProfile({ ...profile, baseUrl })}
          autoCapitalize="none"
          keyboardType="url"
          placeholder="https://your-provider.example/v1"
          hint="手机访问局域网服务时，使用服务电脑的局域网地址。"
        />
      )}
      {profile.protocol !== "system-tts" && (
        <Input
          label={
            profile.protocol === "sherpa-onnx" ? "本地模型引擎" : "模型 ID"
          }
          value={profile.model || ""}
          onChangeText={(model) => setProfile({ ...profile, model })}
          autoCapitalize="none"
        />
      )}
      {original && !native && (
        <Button
          small
          busy={op.busy}
          onPress={async () => {
            const result = await op.run(() =>
              app.request<{ models: string[] }>("providers.models", {
                id: original.id,
              }),
            );
            if (result) {
              setModels(result.models);
              if (!result.models.length)
                app.notify("服务没有返回可选模型，可以手动填写。");
            }
          }}
        >
          读取服务中的模型列表
        </Button>
      )}
      {models.length > 0 && (
        <Select
          label="可选模型"
          value={profile.model || ""}
          options={models.map((model) => ({ id: model, label: model }))}
          onChange={(model) => setProfile({ ...profile, model })}
        />
      )}{" "}
      {profile.protocol === "sherpa-onnx" && (
        <Input
          label="手机本地模型目录"
          value={profile.modelPath || ""}
          onChangeText={(modelPath) => setProfile({ ...profile, modelPath })}
          autoCapitalize="none"
          hint="填写手机已安装的本机模型目录，不能使用桌面的绝对路径。"
        />
      )}
      {!native && (
        <Input
          label="API 密钥"
          secureTextEntry
          value={key}
          onChangeText={(value) => {
            setKey(value);
            setClear(false);
          }}
          autoCapitalize="none"
          autoComplete="off"
          placeholder={
            original?.hasCredential
              ? "已保存 · 留空保留"
              : "填写自己的服务 API Key"
          }
          hint="密钥仅保存在本机安全存储，不随业务数据同步。"
        />
      )}
      {original?.hasCredential && (
        <Toggle
          label="清除本机已保存的密钥"
          value={clear}
          onChange={(value) => {
            setClear(value);
            if (value) setKey("");
          }}
        />
      )}
      {profile.capabilities.includes("tts") && (
        <Input
          label="Voice / 声音 ID"
          value={profile.voice || ""}
          onChangeText={(voice) => setProfile({ ...profile, voice })}
          autoCapitalize="none"
        />
      )}
      <Input
        label="语言"
        value={profile.language || ""}
        onChangeText={(language) => setProfile({ ...profile, language })}
        autoCapitalize="none"
        placeholder="zh / auto"
      />
      <Toggle
        label="启用此服务"
        value={profile.enabled}
        onChange={(enabled) => setProfile({ ...profile, enabled })}
      />
      <Button small onPress={() => setAdvanced(!advanced)}>
        {advanced ? "收起高级配置" : "高级协议配置"}
      </Button>
      {advanced && (
        <Input
          label="附加参数 JSON"
          multiline
          value={options}
          onChangeText={setOptions}
          autoCapitalize="none"
          style={{ fontFamily: "monospace" }}
          hint="按服务商要求填写 App ID、资源标识或本地引擎参数。"
        />
      )}
      <ErrorNotice error={op.error} />
    </Sheet>
  );
}

export function SyncSheet() {
  const { colors, ui } = useTheme();
  const app = useMobile();
  const status = useResource<SyncStatus>("sync-screen", () =>
    app.request("sync.status"),
  );
  const conflicts = useResource<SyncConflict[]>("sync-conflicts", () =>
    app.request("sync.conflicts"),
  );
  const [config, setConfig] = useState<SyncConfig>({
    enabled: false,
    backend: "webdav",
    endpoint: "",
    syncAttachments: true,
  });
  const [baseline, setBaseline] = useState<SyncConfig | null>(null);
  const [secrets, setSecrets] = useState({
    password: "",
    secretAccessKey: "",
    accessKeyId: "",
    passphrase: "",
  });
  const [cleared, setCleared] = useState<string[]>([]);
  const [advanced, setAdvanced] = useState(false);
  const [editingConnection, setEditingConnection] = useState(false);
  const [handoffNotice, setHandoffNotice] = useState<{ error?: string; imported?: boolean }>({});
  const op = useOperation();
  useEffect(() => {
    if (status.data && !baseline) {
      const {
        password: _password,
        secretAccessKey: _key,
        accessKeyId: _id,
        passphrase: _pass,
        ...safe
      } = status.data.config || {};
      const value: SyncConfig = {
        enabled: status.data.enabled,
        backend: "webdav",
        endpoint: "",
        syncAttachments: true,
        ...safe,
      };
      setConfig(value);
      setBaseline(value);
    }
  }, [status.data, baseline]);
  const canImport = !!baseline && !baseline.endpoint.trim() && config.backend === "webdav";
  const changeEndpoint = (text: string) => {
    if (canImport) {
      try {
        const connection = parseWebDavHandoff(text);
        if (connection) {
          const changed = connection.endpoint !== config.endpoint || connection.prefix !== (config.prefix ?? "");
          setConfig({ ...config, ...connection, ...(changed && { username: "" }) });
          if (changed) {
            setSecrets({ password: "", accessKeyId: "", secretAccessKey: "", passphrase: "" });
            setCleared([]);
          }
          setHandoffNotice({ imported: true });
          Keyboard.dismiss();
          return;
        }
      } catch (error) {
        setHandoffNotice({ error: error instanceof Error ? error.message : "无法读取连接信息，请从电脑重新复制。" });
        return;
      }
    }
    setConfig({ ...config, endpoint: text });
    setHandoffNotice({});
  };
  const dirty =
    !!baseline &&
    (JSON.stringify(config) !== JSON.stringify(baseline) ||
      Object.values(secrets).some(Boolean) ||
      !!cleared.length);
  const close = useCloseGuard(dirty);
  const save = async () => {
    if (
      cleared.includes("passphrase") &&
      !(await app.confirm({
        title: "清除加密口令？",
        message:
          "远端的已加密内容仍需要原口令才能读取。请确认你已妥善保留原口令。",
        label: "清除本机口令",
        danger: true,
      }))
    )
      return;
    const result = await op.run(async () => {
      if (config.enabled && !config.endpoint.trim())
        throw new Error("请填写远端存储地址。");
      if (config.enabled && config.backend === "s3" && !config.bucket?.trim())
        throw new Error("请填写存储桶名称。");
      const payload: SyncConfig = { ...config };
      for (const key of [
        "password",
        "secretAccessKey",
        "accessKeyId",
        "passphrase",
      ] as const) {
        if (cleared.includes(key)) payload[key] = "";
        else if (secrets[key]) payload[key] = secrets[key];
      }
      return app.request<SyncStatus>("sync.configure", { config: payload });
    }, "同步设置已保存");
    if (result) {
      setBaseline(config);
      setHandoffNotice({});
      setSecrets({
        password: "",
        secretAccessKey: "",
        accessKeyId: "",
        passphrase: "",
      });
      setCleared([]);
      app.refresh();
    }
  };
  const sync = async () => {
    const result = await op.run(async () => {
      if (dirty) throw new Error("请先保存同步设置。");
      return app.request<SyncStatus>("sync.run");
    });
    if (result) {
      app.refresh();
      app.notify(
        result.status === "error"
          ? result.error || "同步未完成"
          : result.conflicts
            ? `同步已处理，有 ${result.conflicts} 项冲突需要确认`
            : syncStatusLabel(result),
      );
    }
  };
  if (!baseline) return (
    <Sheet title="多设备同步" onClose={app.close}>
      {status.error ? <ErrorNotice error={status.error} retry={status.reload} /> : <Loading />}
    </Sheet>
  );
  return (
    <Sheet
      title="多设备同步"
      onClose={close}
      busy={op.busy}
      footer={
        <View style={ui.row}>
          <Button
            style={ui.grow}
            icon={RefreshCw}
            busy={op.busy}
            disabled={!status.data?.enabled || dirty || status.data.status === "syncing"}
            onPress={sync}
          >
            立即同步
          </Button>
          {(editingConnection || dirty) && <Button
            style={ui.grow}
            tone="primary"
            icon={Save}
            disabled={!dirty || !!handoffNotice.error}
            busy={op.busy}
            onPress={save}
          >
            保存设置
          </Button>}
        </View>
      }
    >
      <Card>
        <View style={[ui.row, ui.between]}>
          <Text style={ui.heading}>
            {syncStatusLabel(status.data)}
          </Text>
          {status.data?.enabled && status.data.config?.syncAttachments === false &&
            <Badge tone="orange">仅同步记录</Badge>}
        </View>
        <Text style={ui.small}>
          最近同步：
          {status.data?.lastSyncedAt
            ? formatDate(status.data.lastSyncedAt)
            : "尚未同步"}
        </Text>
        <Text style={ui.small}>{status.data?.enabled
          ? "手机在前台时自动收发。电脑需打开 ClassMemo 并同步，才能看到手机新增的记录。"
          : "手机可单独记课。需要在自己的电脑查看时，在两端填写相同的存储地址与目录。"}</Text>
        <ErrorNotice error={status.error || status.data?.error} />
      </Card>
      <Text style={ui.small}>手机和教师电脑连接同一存储空间。两台设备可以在不同时间联网。</Text>
      <Toggle
        label="启用多设备同步"
        value={config.enabled}
        onChange={(enabled) => { setConfig({ ...config, enabled }); if (enabled && !config.endpoint.trim()) setEditingConnection(true); }}
      />
      <Button onPress={() => setEditingConnection(!editingConnection)}>
        {editingConnection ? "收起连接设置" : "设置连接"}
      </Button>
      {editingConnection && <>
      <Select
        label="存储方式"
        value={config.backend}
        options={[
          { id: "webdav", label: "WebDAV" },
          { id: "s3", label: "S3 兼容存储" },
        ]}
        onChange={(backend) => {
          setConfig({ ...config, backend: backend as SyncConfig["backend"] });
          setHandoffNotice({});
        }}
      />
      <Input
        label="远端存储地址"
        value={config.endpoint}
        onChangeText={changeEndpoint}
        autoCapitalize="none"
        keyboardType="url"
        placeholder="https://storage.example/dav/"
        hint={canImport && !handoffNotice.imported ? "可输入 WebDAV 地址，或在这里粘贴从电脑复制的连接信息。" : undefined}
      />
      <ErrorNotice error={handoffNotice.error} />
      <Input
        label="同步目录前缀"
        value={config.prefix || ""}
        onChangeText={(prefix) => {
          setConfig({ ...config, prefix });
          setHandoffNotice({});
        }}
        autoCapitalize="none"
        placeholder="留空使用远端地址的根目录"
      />
      {handoffNotice.imported && <Info>已填入电脑的地址和目录。请核对后按需填写用户名、访问密码和同步加密口令，再点「保存设置」。</Info>}
      {config.backend === "webdav" ? (
        <>
          <Input
            label="用户名"
            value={config.username || ""}
            onChangeText={(username) => setConfig({ ...config, username })}
            autoCapitalize="none"
          />
          <Input
            label="访问密码"
            secureTextEntry
            value={secrets.password}
            onChangeText={(password) => setSecrets({ ...secrets, password })}
            autoCapitalize="none"
            placeholder="留空保留原密码"
          />
        </>
      ) : (
        <>
          <Input
            label="Bucket 存储桶"
            value={config.bucket || ""}
            onChangeText={(bucket) => setConfig({ ...config, bucket })}
            autoCapitalize="none"
          />
          <Input
            label="Region 区域"
            value={config.region || ""}
            onChangeText={(region) => setConfig({ ...config, region })}
            autoCapitalize="none"
            placeholder="us-east-1"
          />
          <Input
            label="Access Key ID"
            value={secrets.accessKeyId}
            onChangeText={(accessKeyId) =>
              setSecrets({ ...secrets, accessKeyId })
            }
            autoCapitalize="none"
            placeholder="留空保留原访问 ID"
          />
          <Input
            label="Secret Access Key"
            secureTextEntry
            value={secrets.secretAccessKey}
            onChangeText={(secretAccessKey) =>
              setSecrets({ ...secrets, secretAccessKey })
            }
            autoCapitalize="none"
            placeholder="留空保留原密钥"
          />
        </>
      )}
      <Input
        label="同步加密口令"
        secureTextEntry
        value={secrets.passphrase}
        onChangeText={(passphrase) => setSecrets({ ...secrets, passphrase })}
        autoCapitalize="none"
        placeholder="留空保留已有口令"
        hint="各设备使用相同口令。首次连接时留空，存储空间中的记录与附件将不加密。"
      />
      <Toggle
        label="同步原始录音、图片和文档附件"
        value={config.syncAttachments !== false}
        onChange={(syncAttachments) =>
          setConfig({ ...config, syncAttachments })
        }
      />
      <Button small onPress={() => setAdvanced(!advanced)}>
        {advanced ? "收起凭据管理" : "管理已保存凭据"}
      </Button>
      {advanced &&
        (
          ["password", "accessKeyId", "secretAccessKey", "passphrase"] as const
        ).map((key) => (
          <Toggle
            key={key}
            label={`清除${{ password: "WebDAV 密码", accessKeyId: "S3 访问 ID", secretAccessKey: "S3 密钥", passphrase: "加密口令" }[key]}`}
            value={cleared.includes(key)}
            onChange={(checked) =>
              setCleared((all) =>
                checked ? [...all, key] : all.filter((item) => item !== key),
              )
            }
          />
        ))}
      </>}
      <ErrorNotice error={op.error} />
      {(!!conflicts.data?.length || !!conflicts.error) && <Card>
        <Text style={ui.heading}>
          待处理的冲突 · {conflicts.data?.length || 0}
        </Text>
        <ErrorNotice error={conflicts.error} />
        {conflicts.data?.length ? (
          conflicts.data.map((conflict) => (
            <Pressable accessibilityRole="button"
              key={conflict.id}
              style={ui.item}
              onPress={() => app.open(<ConflictSheet conflict={conflict} />)}
            >
              <View style={ui.grow}>
                <Text style={ui.text}>
                  {String(
                    conflict.local.data.name ||
                      conflict.local.data.title ||
                      conflict.local.data.content ||
                      conflict.local.data.text ||
                      "并行修改",
                  ).slice(0, 50)}
                </Text>
                <Text style={ui.small}>{formatDate(conflict.createdAt)}</Text>
              </View>
              <ChevronRight size={16} color={colors.muted} />
            </Pressable>
          ))
        ) : null}
      </Card>}
      {dirty && <Text style={ui.small}>有未保存的设置修改</Text>}
    </Sheet>
  );
}

function ConflictSheet({ conflict }: { conflict: SyncConflict }) {
  const { ui } = useTheme();
  const app = useMobile();
  const [merge, setMerge] = useState(false);
  const [json, setJson] = useState(
    JSON.stringify(conflict.local.data, null, 2),
  );
  const dirty = json !== JSON.stringify(conflict.local.data, null, 2);
  const close = useCloseGuard(dirty);
  const op = useOperation();
  const resolve = async (choice: "local" | "remote", custom = false) => {
    if (!custom && dirty && !(await app.confirm({
      title: "放弃手动合并的修改？",
      message: `将采用${choice === "local" ? "本机" : "另一设备"}版本，手动编辑的文字不会保存。`,
      label: "放弃并使用此版本", danger: true,
    }))) return;
    const result = await op.run(async () => {
      let data;
      if (custom) {
        try {
          data = JSON.parse(json);
          if (!data || typeof data !== "object" || Array.isArray(data))
            throw new Error();
        } catch {
          throw new Error("合并内容需要是有效 JSON 对象。");
        }
      }
      return app.request("sync.resolve", {
        id: conflict.id,
        expectedChangeId: conflict.local.changeId,
        choice,
        ...(custom ? { data } : {}),
      });
    }, "冲突已处理，新版本已保存在本机");
    if (result) {
      app.refresh();
      app.close();
    }
  };
  return (
    <Sheet
      title="比较冲突版本"
      subtitle="两份内容都已保留，请选择要使用的版本。"
      onClose={close}
      busy={op.busy}
    >
      {(["local", "remote"] as const).map((choice) => (
        <Card key={choice}>
          <View style={[ui.row, ui.between]}>
            <Text style={ui.heading}>
              {choice === "local" ? "本机版本" : "另一设备版本"}
            </Text>
            <Badge>{`修订 ${conflict[choice].revision}`}</Badge>
          </View>
          {conflict[choice].deletedAt && <Badge tone="red">此版本已删除</Badge>}
          <Text style={ui.small}>{formatDate(conflict[choice].updatedAt)}</Text>
          <Text selectable style={[ui.text, { fontSize: 12 }]}>
            {Object.entries(conflict[choice].data)
              .map(
                ([key, value]) =>
                  `${({ name: "名称", title: "标题", text: "记录", content: "内容", summary: "观察", stem: "题干", answer: "答案", note: "备注" } as Record<string, string>)[key] || key}：${typeof value === "object" ? JSON.stringify(value) : String(value)}`,
              )
              .join("\n")}
          </Text>
          <Button
            tone={choice === "local" ? "soft" : "default"}
            busy={op.busy}
            onPress={() => resolve(choice)}
          >
            {choice === "local" ? "使用本机版本" : "使用另一设备版本"}
          </Button>
        </Card>
      ))}
      <Button onPress={() => setMerge(!merge)}>
        {merge ? "收起高级合并" : "手动合并（高级）"}
      </Button>
      {merge && (
        <>
          <Input
            label="合并后的数据 JSON"
            value={json}
            onChangeText={setJson}
            multiline
            style={{ minHeight: 280, fontFamily: "monospace" }}
            autoCapitalize="none"
          />
          <Button
            tone="primary"
            busy={op.busy}
            onPress={() => resolve("local", true)}
          >
            保存合并版本
          </Button>
        </>
      )}
      <ErrorNotice error={op.error} />
    </Sheet>
  );
}
