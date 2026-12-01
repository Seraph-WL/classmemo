import { useCallback, useEffect, useState } from 'react';
import { Download, Trash2 } from 'lucide-react';
import type { PaddleOcrState } from '@classmemo/shared';
import { errorMessage } from '../api';
import { useApp } from '../app-context';
import { Button, InlineError, Panel } from './ui';

export function usePaddlePack() {
  const service = window.classmemo?.paddleOcr;
  const [state, setState] = useState<PaddleOcrState>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const polling = pending || !!state?.downloading;
  useEffect(() => {
    if (!service) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const next = await service!('status');
        if (active) setState(next);
      } catch (cause) {
        if (active) setError(errorMessage(cause));
      } finally {
        if (active && polling) timer = setTimeout(read, 600);
      }
    }
    void read();
    return () => { active = false; clearTimeout(timer); };
  }, [service, polling]);
  const change = useCallback(async (action: 'install' | 'remove') => {
    if (!service) throw Error('当前版本无法管理本机识别包。');
    setPending(true);
    setError('');
    try {
      const next = await service(action);
      setState(next);
      return next;
    } catch (cause) {
      setError(errorMessage(cause));
      throw cause;
    } finally {
      setPending(false);
    }
  }, [service]);
  return { supported: !!service, state, busy: polling, error, change };
}

export function packSize(bytes: number) {
  return (bytes / 1_000_000).toFixed(1) + ' MB';
}

export function PackProgress({ state }: { state?: PaddleOcrState }) {
  const percent = state?.receivedBytes && state.sizeBytes ? Math.min(100, Math.round(state.receivedBytes * 100 / state.sizeBytes)) : undefined;
  return <div className="cm-download-progress">
    <progress max={100} value={percent} aria-label="离线识别包下载进度" /><span>{percent === undefined ? '正在连接下载源…' : percent === 100 ? '正在校验…' : percent + '%'}</span>
  </div>;
}

export function PaddleOcrSettings() {
  const pack = usePaddlePack();
  const { confirm } = useApp();
  if (!pack.supported) return null;
  const change = async (remove: boolean) => {
    if (remove && !await confirm({
      title:'移除离线识别包？', message:'已录入的题目和原件会保留。需要识别新图片时可以重新下载。',
      confirmLabel:'移除识别包', danger:true,
    })) return;
    await pack.change(remove ? 'remove' : 'install').catch(() => {});
  };
  return <Panel title="本机图片识别" padded>
    <div className="list-row">
      <div className="grow">
        <strong className="row-title">PaddleOCR 中英文识别包</strong>
        <p className="row-subtitle">{pack.state?.installed ? '已安装 · ' : ''}可离线提取照片和扫描 PDF 中的文字。{pack.state?.sizeBytes ? '识别包 ' + packSize(pack.state.sizeBytes) + '。' : ''}</p>
      </div>
      {pack.state && <Button small icon={pack.state.installed ? Trash2 : Download} busy={pack.busy}
        onClick={() => void change(pack.state!.installed)}>{pack.state.installed ? '移除识别包' : pack.busy ? '正在下载' : '下载识别包'}</Button>}
    </div>
    {pack.busy && <PackProgress state={pack.state}/>}
    <InlineError error={pack.error} />
  </Panel>;
}
