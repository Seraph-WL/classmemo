import { useEffect, useState } from 'react';
import type { FnHoldState } from '@classmemo/shared';
import { bridge, errorMessage } from '../api';
import { Button, InlineError, Panel } from '../components/ui';

const statusText: Record<FnHoldState['status'], string> = {
  unsupported:'当前系统可用全局录音组合键。Fn／地球键按住录音适用于 macOS 键盘。',
  off:'按住 Fn（地球键）录音，松开后保存到课堂记录。',
  starting:'正在连接 Fn 监听器…', ready:'已就绪。按住 Fn／地球键开始录音，松开即保存到课堂记录。',
  'input-permission':'请在「隐私与安全性 → 输入监控」允许 ClassMemo，返回后重新连接。',
  microphone:'请在「隐私与安全性 → 麦克风」允许 ClassMemo，返回后重新连接。',
  error:'监听已中断，请重新连接。', suspended:'系统已锁屏或休眠，解锁后将重新连接。',
};
export function FnHoldSettings() {
  const api = bridge();
  const [state,setState] = useState<FnHoldState>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  useEffect(() => {
    let live = true;
    const read = () => api.getFnHold?.().then(v => { if (live) setState(v); }).catch(e => { if (live) setError(errorMessage(e)); });
    void read();
    const unsubscribe = api.subscribe(e => { if (e.type === 'fn.state') void read(); });
    return () => { live = false; unsubscribe(); };
  }, [api]);
  const set = async (enabled: boolean) => {
    setBusy(true); setError('');
    try { await api.setFnHold?.(enabled); setState(await api.getFnHold?.()); }
    catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  if (api.platform !== 'darwin' || state?.supported === false) return null;
  return <Panel title="Fn 按住录音" className="cm-pref-card"
    action={<label className="cm-pref-switch">
      <input type="checkbox" aria-label="启用 Fn 按住录音" checked={state?.enabled ?? false}
        disabled={busy || !state} onChange={e => void set(e.target.checked)} />
      <span aria-hidden="true" />
    </label>}>
    {state && <>
      <p className="field-hint" role="status">{state.message || statusText[state.status]}</p>
      {state.enabled && ['error','input-permission','microphone'].includes(state.status) && <div className="button-group mt-sm">
        {state.status !== 'error' && <Button small onClick={() => api.openFnPermission?.(state.status === 'microphone' ? 'microphone' : 'input').catch(e => setError(errorMessage(e)))}>打开系统权限设置</Button>}
        <Button small disabled={busy} onClick={() => void set(true)}>重新连接</Button>
      </div>}
    </>}
    <InlineError error={error}/>
  </Panel>;
}
