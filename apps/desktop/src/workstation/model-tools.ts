import type { DesktopBridge, TokenUsage } from '@classmemo/shared';
import type { Upstream } from './runtime';
import { maskImages } from '../components/image-mask';
import './model-tools.css';

export const diagnoses = {
  AI_KEY: ['API Key 无效', '在「设置 → 模型与语音」核对服务商，再重新填写有效的 API Key。'],
  AI_BALANCE: ['模型账户额度不足', '请在服务商账户中查看余额和可用额度，或换用其他模型。'],
  AI_ACCESS: ['暂时不能使用这个模型', '请确认已开通模型，并核对接口地址、模型名称和使用权限。'],
  AI_RATE: ['请求过于频繁', '请稍等片刻再试。批量处理时，可以先减少图片数量。'],
  AI_TIMEOUT: ['模型响应超时', '请检查网络或本机服务是否正常。也可以减少本次内容再试。'],
} as const;

export function usageSummary(usage: TokenUsage) {
  const number = (n: number) => n.toLocaleString('zh-CN');
  return ['输入 ' + number(usage.input), '输出 ' + number(usage.output), '缓存命中 ' + number(usage.cached),
    ...(usage.cacheWrite ? ['缓存写入 ' + number(usage.cacheWrite)] : []),
    ...(usage.unreported ? [number(usage.unreported) + ' 次未返回用量'] : [])].join(' · ');
}

export function modelDiagnosis(code: unknown, status: unknown) {
  if (typeof code !== 'string' || !Object.hasOwn(diagnoses,code)) return;
  const [title,solution] = diagnoses[code as keyof typeof diagnoses];
  const dialog = document.createElement('dialog');
  dialog.className = 'cm-tool-dialog cm-diagnosis';
  dialog.setAttribute('aria-label','模型错误诊断');
  dialog.innerHTML = '<header>模型错误诊断</header><h2></h2><p></p><footer><code></code><button class="cm-primary" type="button">知道了</button></footer>';
  dialog.querySelector('h2')!.textContent = title;
  dialog.querySelector('p')!.textContent = solution;
  dialog.querySelector('code')!.textContent = code + (typeof status === 'number' && Number.isInteger(status) ? ' · HTTP ' + status : '');
  dialog.querySelector('button')!.onclick = () => dialog.close();
  dialog.onkeydown = event => event.stopPropagation();
  dialog.onclose = () => dialog.remove();
  return dialog;
}

export function thinkingControl(initial: boolean, disabled: boolean, set: (enabled:boolean)=>void) {
  const bar = document.createElement('div');
  bar.className = 'cm-ai-options';
  bar.innerHTML = '<label title="仅对支持该功能的模型生效，可能需要更长时间"><input type="checkbox" role="switch">深度思考</label>' +
    '<details><summary class="cm-ai-meter">本机 Token</summary><p></p></details>';
  const toggle = bar.querySelector('input')!;
  toggle.checked = initial;
  toggle.disabled = disabled;
  toggle.onchange = () => set(toggle.checked);
  return bar;
}

const target = '#aiInput,button[data-act="qm-go"],button[data-act="qi-vis-go"],button[data-act="qk-vis-go"]';
type Staged = { url: string; st: string; masked?: boolean };

export function installModelTools(u: Upstream, bridge: DesktopBridge) {
  let deep = false, disposed = false;
  let usage: TokenUsage | undefined;
  const update = (value: TokenUsage) => {
    if (disposed || !value || value.requests < (usage?.requests || 0)) return;
    usage = value;
    const label = document.querySelector<HTMLElement>('.cm-ai-meter');
    if (label) {
      label.textContent = '本机 Token ' + (usage.input + usage.output).toLocaleString('zh-CN');
      label.title = usageSummary(value);
      label.parentElement!.querySelector('p')!.textContent = label.title;
    }
  };
  const unsubscribe = bridge.subscribe(event => {
    if (event.type === 'model.usage') update(event.usage as TokenUsage);
    if (event.type !== 'model.diagnosis' || document.querySelector('.cm-diagnosis[open]')) return;
    const dialog = modelDiagnosis(event.code,event.httpStatus);
    if (dialog) { document.body.append(dialog); dialog.showModal(); }
  });
  void bridge.request<TokenUsage>('ai.usage').then(update).catch(() => {});
  const attach = (node: HTMLElement) => {
    if (node.id === 'aiInput') {
      if (node.parentElement?.querySelector('.cm-ai-options')) return;
      const bar = thinkingControl(deep, (node as HTMLTextAreaElement).disabled, value => { deep = value; });
      node.after(bar); if (usage) update(usage);
      return;
    }
    const grading = node.dataset.act === 'qm-go', key = node.dataset.act === 'qk-vis-go';
    const staging = () => (grading ? u.QM?.imgs : key ? u.QK?.vis : u.QI?.vis) as Staged[] | undefined;
    const images = staging();
    if (!images?.length || node.previousElementSibling?.classList.contains('cm-mask-button')) return;
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'btn btn-sm btn-light cm-mask-button';
    button.textContent = images.some(item => item.masked) ? '调整遮挡' : '涂抹遮挡';
    button.onclick = async event => {
      event.stopPropagation();
      if (button.disabled) return;
      button.disabled = true;
      const pending = images.filter(img => img.st !== 'ok');
      try {
        const result = await maskImages(pending.map(img => img.url));
        if (!result || !node.isConnected || staging() !== images) return;
        for (const [id,url] of result) Object.assign(pending[id],{url,masked:true});
        if (grading) u.qmRefreshPhoto(); else if (key) u.renderQK(); else u.renderQI();
        u.UI.toast('已遮挡 ' + result.size + ' 张，发送时将使用涂黑后的图片。');
      } catch (error) { u.UI.toast((error as Error).message); }
      finally { button.disabled = false; }
    };
    if (images.some(img => img.st !== 'ok')) node.before(button);
  };
  return {
    deep: () => deep,
    inserted: (nodes: NodeList) => {
      for (const node of nodes) {
        if (!(node instanceof HTMLElement)) continue;
        if (node.matches(target)) attach(node);
        else if (node.childElementCount) node.querySelectorAll<HTMLElement>(target).forEach(attach);
      }
    },
    dispose: () => { disposed = true; unsubscribe(); document.querySelectorAll('.cm-diagnosis,.cm-mask').forEach(node => node.remove()); },
  };
}
