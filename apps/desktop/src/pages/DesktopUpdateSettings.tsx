import { useEffect, useRef, useState } from 'react';
import brandIcon from '../../../../assets/brand/icon.svg';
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
  const checkable = phase && ['idle', 'current', 'error', 'checking'].includes(phase);
  const progress = status?.percent ?? 0;
  return <div className="cm-preferences"><Panel title="桌面更新" className="cm-pref-card">
    <div className="cm-update-product">
      <img width="46" height="46" src={brandIcon} alt=""/>
      <div><strong>ClassMemo</strong><small>{status ? '当前版本 ' + status.current : '正在读取版本…'}</small></div>
    </div>
    <div className="cm-update-state">
      <div role="status">
        {status?.version && ['available','downloading','ready','installing'].includes(status.phase) &&
          <strong>新版本 {status.version}</strong>}
        <p>{phase ? status?.detail || labels[phase] : error ? '' : '正在读取更新状态…'}</p>
      </div>
      {phase === 'downloading' && <div className="cm-download-progress">
        <progress value={progress} max={100} aria-label="下载进度"/><span>{progress}%</span>
      </div>}
      <InlineError error={error} />
      <div className="cm-pref-actions">
        {(checkable || (!status && error)) && <Button tone="primary" icon={RefreshCw}
          disabled={active} busy={phase === 'checking'} onClick={() => void act('check')}>{phase === 'error' ? '重新检查' : '检查更新'}</Button>}
        {phase === 'available' && <Button tone="primary" icon={Download} disabled={active} onClick={() => void act('download')}>下载更新</Button>}
        {phase === 'ready' && <Button tone="primary" icon={RotateCw} disabled={active} onClick={() => void act('install')}>重启并安装</Button>}
        <Button tone={phase === 'unsupported' ? 'default' : 'ghost'} icon={ExternalLink} disabled={phase === 'installing'}
          onClick={() => void bridge().openExternal(releases).catch(e => setError(errorMessage(e)))}>查看发布记录</Button>
      </div>
    </div>
  </Panel></div>;
}
