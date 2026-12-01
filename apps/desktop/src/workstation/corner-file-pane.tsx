import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Pagination } from '../components/Pagination';
import { bridge, errorMessage } from '../api';
import { readCornerText, type CornerFile } from './corner-files';

function CornerFilePane({ file, remove }: { file: CornerFile; remove: () => Promise<void> }) {
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [content, setContent] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [actionsError, setActionsError] = useState('');
  useEffect(() => {
    let live = true;
    setError('');
    setContent('');
    async function load() {
      try {
        setLoading(true);
        if (file.kind === 'pdf') {
          const preview = bridge().previewResourcePage;
          if (!preview) throw Error('当前设备无法预览 PDF。');
          const result = await preview(file.id, page);
          if (live) { setContent(result.image); setTotal(result.total); }
        } else if (file.kind === 'text') {
          const value = await readCornerText(file);
          if (live) setContent(value);
        } else {
          setContent(bridge().attachmentUrl(file.id));
        }
      } catch (err) {
        if (live) setError(errorMessage(err));
      } finally {
        if (live) setLoading(false);
      }
    }
    void load();
    return () => { live = false; };
  }, [file, page, attempt]);

  async function perform(fn: () => Promise<unknown>) {
    setBusy(true);
    setActionsError('');
    try { await fn(); }
    catch (err) { setActionsError(errorMessage(err)); }
    finally { setBusy(false); }
  }

  const mediaError = () => setError('无法读取这个文件，请检查本机副本。');
  return <div data-file-detail>
    <h3>{file.name}</h3>
    <div className="cm-file-actions">
      <small>教师添加 · {file.name.split('.').pop()?.toUpperCase()}</small>
      <button type="button" className="btn btn-light btn-sm" disabled={busy} onClick={() => void perform(() => {
        const save = bridge().saveAttachmentCopy;
        if (!save) throw Error('当前设备无法另存原件。');
        return save(file.id);
      })}>另存原件</button>
      <button type="button" data-remove-file className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void perform(remove)}>移出本角</button>
    </div>
    {actionsError && <p role="alert">{actionsError}</p>}
    {file.kind === 'pdf' && total > 1 && <Pagination label="PDF 分页" unit="页" total={total} pageSize={1} page={page - 1} onChange={p => setPage(p + 1)}/>}
    {loading && <p role="status">正在读取文件…</p>}
    {error ? <div role="alert">{error} <button type="button" className="btn btn-light btn-sm" onClick={() => setAttempt(value => value + 1)}>重试</button></div> :
      file.kind === 'text' ? <div className="cm-corner-file-text">{loading ? '' : content || '文件中没有可读取的文字。'}</div> :
      content && (file.kind === 'audio'
        ? <audio controls preload="metadata" aria-label={file.name} src={content} onError={mediaError}/>
        : <img src={content} alt={file.kind === 'pdf' ? '第 ' + page + ' 页' : file.name} onError={mediaError}/>)}
  </div>;
}

export function mountCornerFile(host: HTMLElement, file: CornerFile, remove: () => Promise<void>) {
  const root = createRoot(host);
  root.render(<CornerFilePane file={file} remove={remove}/>);
  return () => root.unmount();
}
