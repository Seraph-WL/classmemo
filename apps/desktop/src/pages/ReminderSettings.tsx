import { useEffect, useState } from 'react';
import type { DesktopReminderPreferences, DesktopReminderState } from '@classmemo/shared';
import { bridge, errorMessage } from '../api';
import { Button, InlineError, Panel } from '../components/ui';

export function ReminderSettings() {
  const [state, setState] = useState<DesktopReminderState>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    let live = true;
    const api = bridge();
    void api.getReminders?.().then(result => { if (live) setState(result); })
      .catch(failure => { if (live) setError(errorMessage(failure)); });
    const unsubscribe = api.subscribe?.(event => {
      if (event.type === 'reminders.error' && typeof event.message === 'string') {
        setError(event.message); setFeedback('');
      }
    });
    return () => { live = false; unsubscribe?.(); };
  }, []);
  async function save(change: Partial<DesktopReminderPreferences>) {
    if (!state || busy) return;
    const previous = state;
    const preferences = { ...previous.preferences, ...change };
    setState({ ...previous, preferences });
    setBusy(true); setError(''); setFeedback('');
    try {
      const next = await bridge().setReminders!(preferences);
      setState(next);
    } catch (failure) { setState(previous); setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }
  async function test() {
    setBusy(true); setError(''); setFeedback('');
    try {
      await bridge().testReminder!();
      setFeedback('已请求发送测试通知。若未看到，请在系统通知设置中允许 ClassMemo，并检查专注模式。');
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }
  const prefs = state?.preferences;
  return <div className="cm-preferences"><Panel title="系统提醒" className="cm-pref-card">
    <p className="muted">ClassMemo 运行时可提醒，收起窗口后仍然有效。</p>
    {state && !state.supported && <p role="status">此设备当前无法使用系统通知。</p>}
    {!state && !error && <p role="status">正在读取提醒设置…</p>}
    {prefs && <fieldset className="cm-reminder-options" disabled={busy || !state.supported}>
      <div className="cm-reminder-setting">
        <label className="cm-reminder-toggle"><input type="checkbox" checked={prefs.todos} onChange={e => void save({ todos: e.target.checked })}/>待办到期提醒</label>
        <small>只提醒有截止日期的未完成待办。</small>
        {prefs.todos && <label className="cm-reminder-value">仅设日期时的提醒时间
          <input type="time" required value={prefs.todoTime} onChange={e => { if (/^([01]\d|2[0-3]):[0-5]\d$/.test(e.target.value)) void save({ todoTime: e.target.value }); }}/>
        </label>}
      </div>
      <div className="cm-reminder-setting">
        <label className="cm-reminder-toggle"><input type="checkbox" checked={prefs.lessons} onChange={e => void save({ lessons: e.target.checked })}/>课前提醒</label>
        <small>跟随我的课表，调课和停课后自动调整。</small>
        {prefs.lessons && <label className="cm-reminder-value">提醒时间
          <select value={prefs.leadMinutes} onChange={e => void save({ leadMinutes: Number(e.target.value) })}>
            {[5,10,15,30].map(minutes => <option key={minutes} value={minutes}>{'上课前 ' + minutes + ' 分钟'}</option>)}
          </select>
        </label>}
      </div>
      <Button onClick={() => void test()}>发送测试提醒</Button>
    </fieldset>}
    <InlineError error={error || state?.error || ''}/>{feedback && <small role="status">{feedback}</small>}
  </Panel></div>;
}
