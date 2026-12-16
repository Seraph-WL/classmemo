import { useState } from 'react';
import { Copy } from 'lucide-react';
import { useApp } from '../app-context';
import { useOperation } from '../hooks';
import { copyPrompt, protectedPrompt } from '../model-prompts';
import { SceneSetup } from '../pages/ModelScenes';
import { Button, Dialog, Field, InlineError } from './ui';

export function PromptActions({ prompt, disabled, failed, configureLabel = "配置文本模型" }: {
  configureLabel?: string;
  prompt: () => string | Promise<string>; disabled?: boolean; failed?: boolean;
}) {
  const app = useApp();
  const op = useOperation();
  const [manual, setManual] = useState('');
  const [setup, setSetup] = useState(false);
  const copy = () => op.run(async () => {
    const material = await protectedPrompt(await prompt());
    if (await copyPrompt(material)) app.toast('提示词已复制，已替换名单中的姓名和别名。粘贴前请检查其他个人信息。');
    else setManual(material);
  });
  const configured = app.providers.some(p => p.enabled && p.capabilities.includes('text'));
  return <>
    <Button small icon={Copy} disabled={disabled} busy={op.busy} onClick={() => void copy()}>复制脱敏提示词</Button>
    {(!configured || failed) && <Button small tone="ghost" disabled={disabled}
      onClick={() => setSetup(true)}>{configureLabel}</Button>}
    <InlineError error={op.error} />
    {manual && <Dialog title="手动复制提示词" nested onClose={() => setManual('')}>
      <Field label="剪贴板不可用，请选中并复制" hint="已替换名单中的姓名和别名。请检查其他个人信息。">
        <textarea rows={8} readOnly value={manual} onFocus={event => event.target.select()}/>
      </Field>
    </Dialog>}
    {setup && <SceneSetup scene="text" location="local" onClose={() => setSetup(false)} />}
  </>;
}
