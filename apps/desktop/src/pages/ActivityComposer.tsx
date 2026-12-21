import { useEffect, useRef, useState } from 'react';
import { activityExample, activityPrompt, activitySandbox, compileActivity, unwrapActivityResponse, type CoursewareSlide } from '@classmemo/shared';
import { bridge, errorMessage } from '../api';
import { useApp } from '../app-context';
import { useOperation } from '../hooks';
import { protectedPrompt } from '../model-prompts';
import { Button, Dialog, Field, InlineError, Loading } from '../components/ui';
import { PromptActions } from '../components/PromptActions';

export function ActivityPreview({source}: {source:string}) {
  const [result,setResult] = useState<{source:string; url?:string; error?:string}>();
  useEffect(()=>{
    let alive = true;
    let token: string | undefined;
    const release = (url: string) => void bridge().closeActivityPreview?.(url).catch(()=>{});
    (async () => {
      try {
        const url = await bridge().activityPreview?.(source);
        if (!url || !/^classmemo:\/\/activity\/[0-9a-f-]+$/.test(url)) throw Error('当前版本暂不支持互动页。');
        if (!alive) { release(url); return; }
        token = url;
        setResult({source,url});
      } catch (e) { if (alive) setResult({source,error:errorMessage(e)}); }
    })();
    return () => { alive = false; if (token) release(token); };
  },[source]);
  if (result?.source !== source) return <Loading />;
  if (!result.url) return <InlineError error={result.error || '互动页无法打开。'} />;
  return <iframe className="activity-preview" title="沙盒互动页" referrerPolicy="no-referrer" sandbox={activitySandbox} src={result.url} />;
}

export function ActivityComposer({base, add, close, accept}:{
  base:CoursewareSlide; add:boolean; close:()=>void; accept:(page:CoursewareSlide)=>void;
}) {
  const app = useApp();
  const op = useOperation();
  const [title,setTitle] = useState(add ? '课堂探究' : base.title);
  const [source,setSource] = useState(!add && base.interactiveHtml || activityExample);
  const [request,setRequest] = useState('');
  const [editing,setEditing] = useState(false);
  const [revised,setRevised] = useState(!add);
  const [undo,setUndo] = useState('');
  const controller = useRef<AbortController | null>(null);
  const configured = app.providers.some(p => p.enabled && p.capabilities.includes('text'));
  useEffect(()=>()=>controller.current?.abort(),[]);
  const prompt = () => activityPrompt(add ? [base.title,title].filter(Boolean).join(' · ') : title,base.body,
    revised && !error ? source : '',request);
  let error = '';
  try { compileActivity(source); } catch(e) { error = errorMessage(e); }
  const generate = () => op.run(async () => {
    if (!configured) throw Error('请先配置文本模型或复制提示词。');
    const model = (window as unknown as {AIC?:{complete:(messages:{role:string;content:string}[],options:{signal:AbortSignal})=>Promise<string>}}).AIC;
    if (!model?.complete) throw Error('暂时无法调用模型，请复制提示词。');
    const abort = new AbortController();
    controller.current = abort;
    try {
      const material = await protectedPrompt(prompt());
      if (abort.signal.aborted) return;
      const proposed = unwrapActivityResponse(await model.complete([{role:'user',content:material}],{signal:abort.signal}));
      if (abort.signal.aborted) return;
      compileActivity(proposed);
      setUndo(source);
      setSource(proposed);
      setRequest('');
      setEditing(false);
      setRevised(true);
    } finally { controller.current = null; }
  });
  const save = () => {
    if (op.busy || error) return;
    accept({ ...(add ? {body:'',notes:''} : base), title:title.trim() || '课堂探究',interactiveHtml:source });
  };
  return <Dialog wide title={add ? '添加沙盒互动页' : '修改沙盒互动页'} onClose={close} busy={op.busy} footer={<>
    <Button disabled={op.busy} onClick={close}>取消</Button>
    <Button tone="primary" disabled={op.busy || !!error} onClick={save}>{add ? '插入互动页' : '采用修改'}</Button>
  </>}>
    <div className="activity-compose">
      <div className="activity-instructions">
      <Field label="互动页标题"><input maxLength={120} value={title} disabled={op.busy} onChange={e=>setTitle(e.target.value)} /></Field>
      <Field label={revised ? '提修改意见' : '想让学生试一试什么？'} hint="仅使用标题、本页公开正文、互动内容和要求。请勿输入姓名、成绩或私密信息。">
        <textarea rows={2} value={request} maxLength={1000} disabled={op.busy} onChange={e=>setRequest(e.target.value)}
          placeholder={revised ? '例如，把变化范围改成 1 到 20' : '例如，拖动滑杆，观察速度与路程的关系'} />
      </Field>
      {!configured && <p className="field-hint">可直接使用示例，或复制提示词，生成后粘贴 HTML。</p>}
      <div className="button-group">
        {configured && <Button small busy={op.busy} onClick={()=>void generate()}>{revised ? '按意见修改' : 'AI 生成互动页'}</Button>}
        {op.busy && <Button small onClick={()=>controller.current?.abort()}>停止生成</Button>}
        <PromptActions disabled={op.busy} failed={!!op.error} prompt={prompt} />
        <Button small disabled={op.busy} onClick={()=>setEditing(!editing)}>{editing ? '返回预览' : '粘贴 HTML'}</Button>
        {undo && <Button small disabled={op.busy} onClick={()=>{setSource(undo);setUndo('');}}>撤销生成</Button>}
      </div>
      <InlineError error={op.error || error} />
      </div>
      {editing ? <Field label="互动页 HTML" hint="支持单个滑杆、按钮、数值和函数曲线。脚本与外部资源会被拒绝。">
        <textarea className="activity-source" rows={9} spellCheck={false} disabled={op.busy} value={source} maxLength={20000}
          onChange={e=>{const raw=e.target.value;setSource(raw.trimStart().startsWith('```') ? unwrapActivityResponse(raw) : raw);setRevised(true);}} />
      </Field> : !error && <ActivityPreview source={source} />}
    </div>
  </Dialog>;
}
