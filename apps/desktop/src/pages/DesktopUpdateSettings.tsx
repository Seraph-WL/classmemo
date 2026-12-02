import { useEffect, useRef, useState } from 'react';
import brandIcon from '../../../../assets/brand/icon.svg';
import { Download, ExternalLink, RefreshCw, RotateCw } from 'lucide-react';
import type { DesktopUpdate, UpdateAction } from '@classmemo/shared';
import { bridge, errorMessage } from '../api';
import { useApp } from '../app-context';
import { Button, InlineError, Panel, TextLink } from '../components/ui';

const releases = 'https://github.com/Seraph-WL/classmemo/releases/latest';
const labels: Record<DesktopUpdate['phase'], string> = {
  idle: '已开启自动更新，发现新版本会在后台下载。', checking: '正在检查更新…', current: '已是最新版本。',
  available: '有新版本可下载。', downloading: '正在后台下载，可以继续使用工作台。', verifying: '下载完成，正在验证安装包。',
  ready: '退出 ClassMemo 时会安装更新。也可以现在重启。',
  unpublished: '此平台暂未发布更新包，工作台会继续自动检查。',
  installing: '正在准备重启安装…', error: '更新未完成。', unsupported: '当前运行方式支持手动更新。',
};

const laterKey = 'classmemo.desktop-update.dismissed-on';

export function TodayUpdateNotice({ day }: { day: string }) {
  const { navigate, subscribeEvent } = useApp();
  const [version, setVersion] = useState('');
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem(laterKey); } catch { return null; }
  });
  useEffect(() => {
    let receivedEvent = false;
    let live = true;
    const unsubscribe = subscribeEvent(event => {
      if (event.type === 'desktop.update-version' && typeof event.version === 'string') {
        receivedEvent = true;
        setVersion(event.version);
      }
    });
    void bridge().updateDesktop?.('status').then(state => {
      if (live && !receivedEvent && (state.phase === 'ready' || (state.preview && state.phase === 'available'))) {
        setVersion(state.version || '');
      }
    }).catch(() => {});
    return () => { live = false; unsubscribe(); };
  }, [subscribeEvent]);
  const reminder = day + '/' + version;
  if (!version || dismissed === reminder) return null;
  return <Panel title={'ClassMemo ' + version + ' 可更新'} action={<TextLink onClick={() => {
    setDismissed(reminder);
    try { localStorage.setItem(laterKey, reminder); } catch { /* Still hidden for this visit. */ }
  }}>明天再说</TextLink>}>
    <div className="panel-body"><Button small onClick={() => void navigate({page:'settings', action:'update'})}>查看更新</Button></div>
  </Panel>;
}

export function DesktopUpdateSettings() {
  const app = useApp();
  const [status, setStatus] = useState<DesktopUpdate>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  const pendingRequest = useRef<symbol | undefined>(undefined);
  const refresh = async (action: UpdateAction) => {
    if (action === 'status' && pendingRequest.current) return;
    const request = Symbol(action);
    pendingRequest.current = request;
    try {
      const next = await bridge().updateDesktop?.(action);
      if (!next) throw Error('此版本需要从正式发布页下载安装包。');
      if (mounted.current && request === pendingRequest.current) { setStatus(next); setError(''); }
    } catch (failure) {
      if (mounted.current && request === pendingRequest.current) setError(errorMessage(failure));
    } finally {
      if (request === pendingRequest.current) pendingRequest.current = undefined;
    }
  };
  useEffect(() => {
    mounted.current = true;
    void refresh('status');
    return () => { mounted.current = false; };
  }, []);
  const phase = status?.phase;
  useEffect(() => {
    if (!phase || phase === 'unsupported') return;
    const timer = setInterval(() => void refresh('status'), ['checking', 'downloading', 'verifying', 'installing'].includes(phase) ? 700 : 5000);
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
  const active = busy || phase === 'checking' || phase === 'downloading' || phase === 'verifying' || phase === 'installing';
  const checkable = phase && (['idle', 'current', 'error', 'unpublished', 'checking'].includes(phase) || (status?.preview && phase === 'available'));
  const description = phase === 'current' && status?.preview ? '暂时没有比此体验版更新的正式版。' :
    phase === 'idle' && status?.preview ? '会自动检查正式版。首次换用正式版时，请从发布页安装。' :
    phase === 'available' && status?.preview ? '正式版已发布。安装后，后续版本会自动下载。' :
    phase ? status?.detail || labels[phase] : error ? '' : '正在读取更新状态…';
  const progress = status?.percent ?? 0;
  return <div className="cm-preferences"><Panel title="桌面更新" className="cm-pref-card">
    <div className="cm-update-product">
      <img width="46" height="46" src={brandIcon} alt=""/>
      <div><strong>ClassMemo</strong><small>{status ? (status.preview ? '本地体验版 ' : '当前版本 ') + status.current : '正在读取版本…'}</small></div>
    </div>
    <div className="cm-update-state">
      <div role="status">
        {status?.version && ['available','downloading','verifying','ready','installing'].includes(status.phase) &&
          <strong>新版本 {status.version}</strong>}
        <p>{description}</p>
        {status?.lastCheckAt && <small>上次检查 {new Date(status.lastCheckAt).toLocaleString('zh-CN', {
          month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
        })}</small>}
      </div>
      {phase === 'downloading' && <div className="cm-download-progress">
        <progress value={progress} max={100} aria-label="下载进度"/><span>{progress}%</span>
      </div>}
      <InlineError error={error} />
      <div className="cm-pref-actions">
        {(checkable || (!status && error)) && <Button tone={phase === 'available' ? 'default' : 'primary'} icon={RefreshCw}
          disabled={active} busy={phase === 'checking'} onClick={() => void act('check')}>{phase === 'error' ? '重新检查' : '检查更新'}</Button>}
        {phase === 'available' && !status?.preview && <Button tone="primary" icon={Download} disabled={active} onClick={() => void act('download')}>下载更新</Button>}
        {phase === 'ready' && <Button tone="primary" icon={RotateCw} disabled={active} onClick={() => void act('install')}>重启并安装</Button>}
        <Button tone={status?.preview && phase === 'available' ? 'primary' : phase === 'unsupported' ? 'default' : 'ghost'} icon={ExternalLink} disabled={phase === 'installing'}
          onClick={() => void bridge().openExternal(releases).catch(e => setError(errorMessage(e)))}>{phase === 'available' && status?.preview ? '下载正式版' : '查看发布记录'}</Button>
      </div>
    </div>
  </Panel></div>;
}
