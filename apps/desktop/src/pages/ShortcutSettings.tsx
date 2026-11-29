import { FnHoldSettings } from "./FnHoldSettings";
import { useState, type KeyboardEvent } from 'react';
import { defaultShortcuts, validShortcut, type ShortcutAction, type ShortcutState } from '@classmemo/shared';
import { bridge, errorMessage } from '../api';
import { useResource } from '../hooks';
import { Panel, InlineError, Button } from '../components/ui';

export function ShortcutSettings() {
  const desktop = bridge();
  const mac = desktop.platform === 'darwin';
  const settings = useResource<ShortcutState>('desktop-shortcuts', async () => {
    if (!desktop.getShortcuts) throw Error('此版本无法读取系统快捷键。');
    return desktop.getShortcuts();
  });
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
  const format = (value: string) => value.replace('CommandOrControl', mac ? '⌘' : 'Ctrl').replace('Space', '空格').replace('Alt', mac ? 'Option' : 'Alt').replaceAll('+', ' + ');
  return <><Panel title="快捷键">
    <InlineError error={error || settings.error} />
    <div className="cm-shortcut-row"><strong>搜索工作空间</strong><kbd>{format('CommandOrControl+K')}</kbd></div>
    {(['records', 'recording'] as const).map(action => {
      const item = settings.data?.[action];
      const label = action === 'records' ? '打开课堂记录' : '开始或结束录音';
      return <div className="cm-shortcut-row" key={action}>
        <div className="grow"><strong>{label}</strong><small>{item?.accelerator && !item.active ? '系统未能注册，请更换组合键' : '在其他应用中也可使用'}</small></div>
        <Button small disabled={busy || !item} aria-label={'修改' + label + '快捷键'} onClick={() => { setError(''); setCapture(action); }}
          onBlur={() => setCapture(null)} onKeyDown={e => record(e, action)}>
          {capture === action ? '按下新的组合键…' : format(item?.accelerator || '') || '未设置'}
        </Button>
        {item?.accelerator && <Button small tone="ghost" disabled={busy} onClick={() => void save(action, '')}>停用</Button>}
        {item && item.accelerator !== defaultShortcuts[action] && <Button small tone="ghost" disabled={busy} onClick={() => void save(action, defaultShortcuts[action])}>恢复默认</Button>}
      </div>;
    })}
  </Panel><FnHoldSettings /></>;
}
