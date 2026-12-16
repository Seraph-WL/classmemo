import { useState } from "react";
import { Cloud, Download, Eye, Laptop, Mic, WandSparkles } from "lucide-react";
import type { ModelDescriptor, ProviderProfile, Task } from "@classmemo/shared";
import { request } from "../api";
import { useApp } from "../app-context";
import { useGuardedClose, useOperation, useResource } from "../hooks";
import { Button, Dialog, Field, InlineError, Loading, Tabs } from "../components/ui";
import { PaddleOcrSettings } from "../components/PaddleOcrPack";
import { presetProfile, providerPresets } from "./provider-presets";

type Scene = "asr" | "vision" | "text";
type Location = ProviderProfile["location"];
const scenes = {
  asr: { title:"录音转文字", icon:Mic, preset:"doubao-asr", hint:"课堂录音、导入音频" },
  vision: { title:"拍照识题与批改", icon:Eye, preset:"qwen-vl", hint:"识别题目、检查答卷" },
  text: { title:"评语与教案生成", icon:WandSparkles, preset:"qwen", hint:"课堂整理、学情小结、课件与祝福" },
};

export function ModelScenes() {
  const { providers } = useApp();
  const [choice, setChoice] = useState<{scene:Scene; location:Location}>();
  return <>
    <div className="capability-grid model-scenes">
      {(Object.keys(scenes) as Scene[]).map(scene => {
        const { title, icon:Icon, hint } = scenes[scene];
        const available = providers.filter(p => p.enabled && p.capabilities.includes(scene));
        const selected = available.find(p => p.defaults?.includes(scene)) ?? (available.length === 1 ? available[0] : undefined);
        return <section className="capability-card" key={scene} aria-label={title}>
          <div className="row"><Icon /><strong>{title}</strong></div>
          <div className="subtle tiny mt-sm">{hint}</div>
          <div className="button-group mt">
            <Button small icon={Laptop} onClick={() => setChoice({scene, location:"local"})}>本机离线</Button>
            <Button small icon={Cloud} onClick={() => setChoice({scene, location:"cloud"})}>云端 API</Button>
          </div>
          {!!available.length && <div className="subtle tiny mt-sm" style={{overflowWrap:"anywhere"}}>
            {selected ? "当前服务 · " + selected.name : "已配置多个服务，请指定默认服务"}
          </div>}
        </section>;
      })}
    </div>
    {choice && <SceneSetup {...choice} onClose={() => setChoice(undefined)} />}
  </>;
}

function LocalSpeech({onClose}: {onClose: () => void}) {
  const app = useApp();
  const op = useOperation();
  const catalog = useResource<ModelDescriptor[]>("models.catalog", () => request("models.catalog"));
  const available = catalog.data?.filter(m => m.supported !== false && m.available !== false);
  const [id, setId] = useState("");
  const model = available?.find(m => m.id === id) ?? available?.find(m => m.installed) ?? available?.[0];
  const pending = app.tasks.find(task => task.kind === "models.install" &&
    (task.result as {modelId?:string} | undefined)?.modelId === model?.id && ["queued", "running"].includes(task.status));
  const activate = async () => {
    if (!model) return;
    if (!model.installed) {
      const task = await op.run(() => request<Task>("models.install", {id:model.id}), "下载已开始，完成后可设为默认转写服务");
      if (task) app.refresh();
      return;
    }
    const saved = await op.run(() => {
      if (!model.modelPath) throw Error("找不到下载的模型文件，请刷新后重试。");
      return request("providers.save", {profile:{
        id:crypto.randomUUID(), name:model.name, protocol:"sherpa-onnx", location:"local",
        enabled:true, capabilities:["asr"], defaults:["asr"], model:model.engine || model.id, modelPath:model.modelPath,
      }});
    }, "已启用本机转写");
    if (saved) { app.refresh(); onClose(); }
  };
  if (catalog.error) return <InlineError error={catalog.error} retry={catalog.reload} />;
  if (!model) return catalog.loading ? <Loading /> : <p className="info-box">当前版本未提供离线转写包，请使用支持本机语音的版本或选择云端 API。</p>;
  return <>
    <Field label="离线转写包" hint="首次下载需要联网。启用后在本机转写，不用 API Key。">
      <select value={model.id} onChange={e => setId(e.target.value)}>
        {available?.map(m => <option key={m.id} value={m.id}>{m.name} · {m.installed ? "已安装" : m.sizeBytes ? Math.ceil(m.sizeBytes / 1024 / 1024) + " MB" : "待下载"}</option>)}
      </select>
    </Field>
    <Button tone="primary" icon={model.installed ? undefined : Download} busy={op.busy || !!pending} onClick={() => void activate()}>
      {model.installed ? "启用并设为默认转写服务" : pending ? "正在下载 " + Math.round(pending.progress * 100) + "%" : "下载离线转写包"}
    </Button>
    <InlineError error={op.error}/>
  </>;
}

export function SceneSetup({scene, location, onClose}: {scene:Scene; location:Location; onClose: () => void}) {
  const app = useApp();
  const op = useOperation();
  const [mode, setMode] = useState(location);
  const [selected, setSelected] = useState(scenes[scene].preset);
  const [key, setKey] = useState("");
  const [model, setModel] = useState(scene === "text" ? providerPresets.find(p => p.id === "ollama")!.model : "");
  const cloud = mode === "cloud";
  const templates = providerPresets.filter(p => p.model && p.protocol !== "ollama" && p.capabilities.includes(scene));
  const template = cloud ? templates.find(p => p.id === selected)! : providerPresets.find(p => p.id === "ollama")!;
  const close = useGuardedClose(!!key, onClose);
  const probe = useOperation();
  const [result, setResult] = useState<{ok:boolean; message:string}>();
  const busy = op.busy || probe.busy;
  const resetFeedback = () => { setResult(undefined); op.clearError(); probe.clearError(); };
  const draft = () => {
    if (cloud && !key.trim()) throw Error("请填写所选服务商的 API Key。");
    if (!cloud && !model.trim()) throw Error("请填写已安装的本机模型名称。");
    const profile = presetProfile(template, crypto.randomUUID());
    profile.capabilities = profile.defaults = [scene];
    if (!cloud) {
      profile.name = "本机 · " + model.trim();
      profile.model = model.trim();
    }
    return {profile, ...(cloud ? {apiKey:key.trim()} : {})};
  };
  const test = async () => {
    resetFeedback();
    const response = await probe.run(() => request<{ok:boolean; message:string}>("providers.test", draft()));
    setResult(response);
  };
  const save = async () => {
    resetFeedback();
    const saved = await op.run(() => request("providers.save", draft()), "服务已保存并设为本场景默认");
    if (saved) { app.refresh(); onClose(); }
  };
  return <Dialog title={scenes[scene].title} busy={busy} onClose={() => void close()}
    footer={<>
      <Button disabled={busy} onClick={() => void close()}>关闭</Button>
      {(cloud || scene !== "asr") && <>
        <Button busy={probe.busy} disabled={op.busy || !(cloud ? key : model).trim()} onClick={() => void test()}>测试连接</Button>
        <Button tone="primary" busy={op.busy} disabled={probe.busy} onClick={() => void save()}>保存并设为默认</Button>
      </>}
    </>}>
    <div className="mb"><Tabs label="选择处理方式" options={[{id:"local",label:"本机离线 · 免 Key"},{id:"cloud",label:"云端 API"}]}
      value={mode} onChange={next => { if (!busy && next !== mode) { setMode(next); setKey(""); resetFeedback(); } }} /></div>
    {cloud ? <>
      <Field label="云端服务商">
        <select disabled={busy} value={selected} onChange={e => { setSelected(e.target.value); setKey(""); resetFeedback(); }}>
          {templates.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </Field>
      <Field label="API Key" hint="使用所选服务商的密钥。密钥仅保存在本机，调用时会把相关材料发送给该服务。">
        <input type="password" autoComplete="off" placeholder="粘贴服务商提供的 API Key" readOnly={busy} value={key} onChange={e => {setKey(e.target.value); resetFeedback();}} />
      </Field>
      <p className="subtle tiny">{scene === "asr" ? "录音将按原样上传。" : scene === "vision" ? "答卷和照片将按原样上传，请先遮挡姓名。" : "调用前请检查文字中的个人信息。"}</p>
    </> : scene === "asr" ? <LocalSpeech onClose={onClose}/> : <>
      <Field label={scene === "vision" ? "本机视觉模型名称" : "本机文本模型名称"}
        hint={scene === "vision" ? "识题和批改需要在本机安装并运行支持看图的 Ollama 模型。只提取文字可使用下面的识别包。" : "先在本机安装并启动 Ollama，填写已经下载的模型名称。"}>
        <input value={model} readOnly={busy} onChange={e => {setModel(e.target.value); resetFeedback();}} placeholder="填写已安装的模型名称" />
      </Field>
      {scene === "vision" && <>
        <p className="subtle tiny mb">离线文字识别包只提取文字，不能批改答卷。</p>
        <PaddleOcrSettings />
      </>}
    </>}
    {result && <div role="status" className={"info-box mt-sm" + (result.ok ? "" : " warning")}>{result.message}</div>}
    <InlineError error={op.error || probe.error}/>
  </Dialog>;
}
