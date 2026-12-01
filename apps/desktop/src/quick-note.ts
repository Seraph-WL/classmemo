import './quick-note.css';

const api = (window as unknown as {quickNote:{save(id:string,text:string):Promise<void>;platform:string}}).quickNote;
const editor = document.querySelector<HTMLTextAreaElement>('#note-text')!;
const button = document.querySelector<HTMLButtonElement>('button')!;
const status = document.querySelector<HTMLElement>('#status')!;
const key = 'classmemo.quick-note.buffer.v1';
let id = 'jot_' + crypto.randomUUID();
let busy = false;
try {
  const raw = localStorage.getItem(key);
  if (raw) {
    const draft = JSON.parse(raw);
    if (typeof draft.text === 'string' && /^jot_[a-f0-9-]{36}$/.test(draft.id)) {
      id = draft.id;
      editor.value = draft.text;
      status.textContent = '已恢复上次的草稿';
    }
  }
} catch { status.textContent = '本机草稿不可用，写完请点「记下」'; }
function updateButton() { button.disabled = busy || !editor.value.trim(); }
function remember() {
  updateButton();
  try {
    if (editor.value) localStorage.setItem(key, JSON.stringify({ id, text:editor.value }));
    else localStorage.removeItem(key);
    status.textContent = editor.value ? '临时草稿已保存在本机' : '保存到课堂记录';
  } catch { status.textContent = '临时草稿未保存，写完请点「记下」'; }
}
editor.addEventListener('input', remember);
const form = document.querySelector('form')!;
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy || !editor.value.trim()) return;
  busy = true; editor.readOnly = true; updateButton();
  try {
    await api.save(id, editor.value);
    try { localStorage.removeItem(key); } catch { /* A retried save uses the same record ID. */ }
    editor.value = '';
    status.textContent = '已存入课堂记录';
    setTimeout(() => window.close(), 300);
  } catch (error) {
    status.textContent = (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    busy = false; editor.readOnly = false; updateButton(); editor.focus();
  }
});
document.addEventListener('keydown', event => {
  if (event.isComposing || event.keyCode === 229 || busy) return;
  if (event.key === 'Escape') { event.preventDefault(); window.close(); }
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); form.requestSubmit(); }
});
document.querySelector('kbd')!.textContent = api.platform === 'darwin' ? '⌘ ↵' : 'Ctrl ↵';
updateButton(); editor.focus(); editor.setSelectionRange(editor.value.length, editor.value.length);
