import { useCallback, useEffect, useRef, useState } from 'react';
import type { DesktopReminderPreferences, DesktopReminderState } from '@classmemo/shared';
import { bridge, errorMessage } from '../api';
import { Button, InlineError, Panel } from '../components/ui';

export function ReminderSettings() {
  const api = bridge();
  const [state, setState] = useState<DesktopReminderState>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const readVersion = useRef(0);
  const refresh = useCallback(async () => {
    const version = ++readVersion.current;
    try {
      if (!api.getReminders) throw Error('当前版本无法读取提醒设置。');
      const latest = await api.getReminders();
      if (version === readVersion.current) {
        setState(latest);
        setError('');
      }
    } catch (failure) {
      if (version === readVersion.current) setError(errorMessage(failure));
    }
  }, [api]);
  useEffect(() => {
    void refresh();
    window.addEventListener('focus', refresh);
    const unsubscribe = api.subscribe?.(event => {
      if (event.type === 'reminders.error' && typeof event.message === 'string') {
        readVersion.current++;
        setError(event.message); setFeedback('');
      }
    });
    return () => {
      readVersion.current++;
      window.removeEventListener('focus', refresh);
      unsubscribe?.();
    };
  }, [api, refresh]);
  async function save(change: Partial<DesktopReminderPreferences>) {
    if (!state || busy) return;
    readVersion.current++;
    const previous = state;
    const preferences = { ...previous.preferences, ...change };
    setState({ ...previous, preferences });
    setBusy(true); setError(''); setFeedback('');
    try {
      const next = await api.setReminders!(preferences);
      setState(next);
    } catch (failure) { setState(previous); setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }
  async function test() {
    setBusy(true); setError(''); setFeedback('');
    try {
      await api.testReminder!();
      setFeedback('已请求发送测试提醒。若未看到，请检查通知权限和勿扰模式。');
      await refresh();
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }
  async function openSettings() {
    setBusy(true); setError(''); setFeedback('');
    try {
      await api.openReminderSettings!();
      setFeedback('调整权限后，可在这里发送测试提醒。');
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }
  const prefs = state?.preferences;
  const settingsPath = api.platform === 'darwin' ? '系统设置 → 通知' :
    api.platform === 'win32' ? '设置 → 系统 → 通知' : '桌面环境的通知设置';
  const canOpenSettings = !!api.openReminderSettings && ['darwin', 'win32'].includes(api.platform);
  return <div className="cm-preferences"><Panel title="系统提醒" className="cm-pref-card">
    <p className="muted">ClassMemo 运行时可提醒，收起窗口后仍然有效。</p>
    {state && !state.supported && <p role="status">此设备当前无法使用系统通知。</p>}
    {!state && !error && <p role="status">正在读取提醒设置…</p>}
    {state?.supported && <section className="cm-reminder-setting" aria-label="系统通知权限">
      <strong>系统通知权限</strong>
      <small>请在「{settingsPath}」中允许 ClassMemo 发送通知。权限状态以系统设置为准。</small>
      {api.platform === 'darwin' && <small>{prefs?.todos || prefs?.lessons
        ? '如果之前选过「不允许」，请点「打开系统通知设置」更改权限，然后发送测试提醒。'
        : '首次开启下方任一提醒时，如果系统询问，请选择「允许」。'}</small>}
      <div className="button-group">
        {canOpenSettings && <Button tone="primary" disabled={busy} onClick={() => void openSettings()}>打开系统通知设置</Button>}
        <Button disabled={busy} onClick={() => void test()}>发送测试提醒</Button>
      </div>
    </section>}
    <InlineError error={error || state?.error} retry={!state ? () => void refresh() : undefined}/>
    {feedback && !error && !state?.error && <small role="status">{feedback}</small>}
    {prefs && <fieldset className="cm-reminder-options" disabled={busy || !state.supported}>
      <div className="cm-reminder-setting">
        <label className="cm-reminder-toggle cm-switch-label"><input type="checkbox" className="cm-switch-input" checked={prefs.todos} onChange={e => void save({ todos: e.target.checked })}/>待办到期提醒</label>
        <small>只提醒有截止日期的未完成待办。</small>
        {prefs.todos && <label className="cm-reminder-value">仅设日期时的提醒时间
          <input type="time" required value={prefs.todoTime} onChange={e => { if (/^([01]\d|2[0-3]):[0-5]\d$/.test(e.target.value)) void save({ todoTime: e.target.value }); }}/>
        </label>}
      </div>
      <div className="cm-reminder-setting">
        <label className="cm-reminder-toggle cm-switch-label"><input type="checkbox" className="cm-switch-input" checked={prefs.lessons} onChange={e => void save({ lessons: e.target.checked })}/>课前提醒</label>
        <small>跟随我的课表，调课和停课后自动调整。</small>
        {prefs.lessons && <label className="cm-reminder-value">提醒时间
          <select value={prefs.leadMinutes} onChange={e => void save({ leadMinutes: Number(e.target.value) })}>
            {[5,10,15,30].map(minutes => <option key={minutes} value={minutes}>{'上课前 ' + minutes + ' 分钟'}</option>)}
          </select>
        </label>}
      </div>
    </fieldset>}
  </Panel></div>;
}
