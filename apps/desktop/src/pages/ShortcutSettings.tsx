import { FnHoldSettings } from "./FnHoldSettings";
import { useState, type KeyboardEvent } from 'react';
import { defaultShortcuts, validShortcut, type ShortcutAction, type ShortcutState } from '@classmemo/shared';
import { bridge, errorMessage } from '../api';
import { useResource } from '../hooks';
import { Pencil } from 'lucide-react';
import { Panel, InlineError, Button } from '../components/ui';

export function ShortcutSettings() {
  const desktop = bridge();
  const mac = desktop.platform === 'darwin';
  const settings = useResource<ShortcutState>('desktop-shortcuts', async () => {
    if (!desktop.getShortcuts) throw Error('此版本无法读取系统快捷键。');
    return desktop.getShortcuts();
  }, { refreshOnWorkspaceChange: false });
  const [capture, setCapture] = useState<ShortcutAction | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (action: ShortcutAction, key: string) => {
    setCapture(null); setBusy(true); setError('');
    try {
      if (!desktop.setShortcut) throw Error('此版本无法修改快捷键。');
      await desktop.setShortcut(action, key); settings.reload();
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  const record = (e: KeyboardEvent<HTMLButtonElement>, action: ShortcutAction) => {
    if (capture !== action || e.key === 'Tab') return;
    e.preventDefault(); e.stopPropagation();
    if (e.key === 'Escape') { setCapture(null); return; }
    if (['Control', 'Meta', 'Alt', 'Shift'].includes(e.key)) return;
    const primary = mac ? e.metaKey : e.ctrlKey;
    const key = e.code.replace(/^(Key|Digit)/, '');
    const value = [primary && 'CommandOrControl', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join('+');
    if (!validShortcut(value) || (mac ? e.ctrlKey : e.metaKey)) {
      setError('请按 ' + (mac ? '⌘ 或 Option' : 'Ctrl 或 Alt') + ' 加字母、数字、空格或功能键。'); return;
    }
    void save(action, value);
  };
  const keycaps = (accelerator: string) => accelerator.split('+').map(key => {
    const name = key === 'CommandOrControl' ? (mac ? '⌘' : 'Ctrl') : key === 'Alt' && mac ? '⌥' :
      key === 'Shift' && mac ? '⇧' : key === 'Space' ? '空格' : key;
    return <kbd key={key}>{name}</kbd>;
  });
  return <div className="cm-preferences">
    <Panel title="快捷键" className="cm-pref-card">
      <div className="cm-shortcut-row"><div><strong>搜索工作空间</strong><small>在 ClassMemo 内使用</small></div>
        <span className="cm-keycaps">{keycaps('CommandOrControl+K')}</span></div>
      {(['quickNote', 'records', 'recording'] as const).map(action => {
        const item = settings.data?.[action];
        const label = action === 'quickNote' ? '随手记' : action === 'records' ? '打开课堂记录' : '开始或结束录音';
        const listening = capture === action;
        return <div className="cm-shortcut-row" key={action}>
          <div><strong>{label}</strong><small>{listening ? '按 Esc 取消' :
            item && !item.accelerator ? '已停用' : item?.accelerator && !item.active ? '组合键不可用，可换一组' : '在其他应用中也可使用'}</small></div>
          <div className="cm-pref-actions">
            <button type="button" className="cm-key-edit" aria-pressed={listening} disabled={busy || !item}
              aria-label={'修改' + label + '快捷键'} onClick={() => { setError(''); setCapture(listening ? null : action); }}
              onBlur={() => setCapture(null)} onKeyDown={e => record(e, action)}>
              {listening ? '按下新的组合键…' : <>{item?.accelerator ? keycaps(item.accelerator) : item ? '设置组合键' : '正在读取…'}<Pencil size={13} aria-hidden="true"/></>}
            </button>
            {item?.accelerator && <Button small tone="ghost" disabled={busy} onClick={() => void save(action, '')}>停用</Button>}
            {item && item.accelerator !== defaultShortcuts[action] && <Button small tone="ghost" disabled={busy} onClick={() => void save(action, defaultShortcuts[action])}>恢复默认</Button>}
          </div>
        </div>;
      })}
      <InlineError error={error || settings.error} />
    </Panel>
    <FnHoldSettings />
  </div>;
}
