import { useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, RefreshCw, RotateCw } from 'lucide-react';
import type { DesktopUpdate, UpdateAction } from '@classmemo/shared';
import { bridge, errorMessage } from '../api';
import { useApp } from '../app-context';
import { Button, InlineError, Panel } from '../components/ui';

const releases = 'https://github.com/Seraph-WL/classmemo/releases/latest';
const labels: Record<DesktopUpdate['phase'], string> = {
  idle: '工作台会在后台检查并下载正式更新。', checking: '正在检查更新…', current: '已是最新正式版本。',
  available: '有新版本可下载。', downloading: '正在下载安装包…', ready: '更新已准备好，正常退出应用时安装。也可以现在重启。',
  installing: '正在准备重启安装…', error: '更新未完成。', unsupported: '当前运行方式支持手动更新。',
};

export function DesktopUpdateSettings() {
  const app = useApp();
  const [status, setStatus] = useState<DesktopUpdate>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  const refresh = async (action: UpdateAction) => {
    try {
      const next = await bridge().updateDesktop?.(action);
      if (!next) throw Error('此版本需要从正式发布页下载安装包。');
      if (mounted.current) { setStatus(next); setError(''); }
    } catch (failure) { if (mounted.current) setError(errorMessage(failure)); }
  };
  useEffect(() => {
    mounted.current = true;
    void refresh('status');
    return () => { mounted.current = false; };
  }, []);
  const phase = status?.phase;
  useEffect(() => {
    if (!phase || phase === 'unsupported') return;
    const timer = setInterval(() => void refresh('status'), ['checking', 'downloading', 'installing'].includes(phase) ? 700 : 5000);
    return () => clearInterval(timer);
  }, [phase]);
  const act = async (action: UpdateAction) => {
    setBusy(true);
    try {
      if (action === 'install' && !(await app.confirm({
        title: '重启并安装更新？', message: 'ClassMemo 将关闭工作台并启动新版本。', confirmLabel: '重启并安装',
      }))) return;
      await refresh(action);
    } finally { if (mounted.current) setBusy(false); }
  };
  const active = busy || phase === 'checking' || phase === 'downloading' || phase === 'installing';
  return <Panel padded title="桌面更新">
    {status && <p>当前版本 {status.current}{status.version && <> · 新版本 {status.version}</>}</p>}
    <p role="status">{phase ? status?.detail || labels[phase] : error ? '' : '正在读取更新状态…'}</p>
    {phase === 'downloading' && <p><progress value={status?.percent ?? 0} max={100} aria-label="下载进度" /> {status?.percent ?? 0}%</p>}
    {error && <InlineError error={error} />}
    <div className="button-row">
      {phase && phase !== 'unsupported' && phase !== 'ready' && <Button icon={RefreshCw} disabled={active} onClick={() => void act('check')}>检查更新</Button>}
      {phase === 'available' && <Button tone="primary" icon={Download} disabled={active} onClick={() => void act('download')}>下载更新</Button>}
      {phase === 'ready' && <Button tone="primary" icon={RotateCw} disabled={active} onClick={() => void act('install')}>重启并安装</Button>}
      <Button icon={ExternalLink} disabled={phase === 'installing'} onClick={() => void bridge().openExternal(releases).catch(e => setError(errorMessage(e)))}>正式发布页</Button>
    </div>
  </Panel>;
}
