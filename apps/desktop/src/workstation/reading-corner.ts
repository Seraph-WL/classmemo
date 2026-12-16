import { bridge, errorMessage } from '../api';
import type { Upstream } from './runtime';
import { englishSentences, mountReadingLaunch } from './read-aloud-material';
import { shelves, type Reading } from './readings/shelf';
import { cornerFiles, importCornerFiles, removeCornerFile, restoreCornerFile, type CornerFile, type CornerKind } from './corner-files';
import { mountCornerFile } from './corner-file-pane';
import { escapeMarkup } from './classroom-model';

const filesTab = '我的资料';
const featured = '书架精选';
export function cornerTabs(labels: string[], group: string) {
  const tabs = [...labels, filesTab].map(label => '<button type="button" class="btn btn-sm btn-light" data-corner-tab="' +
    escapeMarkup(label) + '"' + (label === filesTab ? ' data-corner-files' : '') + ' aria-pressed="false">' + escapeMarkup(label) + '</button>');
  return '<div class="cm-corner-bar"><div class="cm-shelves" role="group" aria-label="' + group + '">' + tabs.join('') +
    '</div><button type="button" class="btn btn-sm btn-light" data-add-corner-files>添加文件</button></div>' +
    '<div class="cm-corner-message" role="status"></div>';
}

export const cornerDesk = '<div class="cm-reading-desk" hidden><section aria-label="篇目目录"><input type="search" class="inp" placeholder="搜篇名、作者或正文" aria-label="搜索当前书架">' +
  '<div class="cm-reading-tools"><div class="cm-reading-count" role="status"></div><button type="button" data-curriculum-filter class="btn btn-ghost btn-sm" aria-pressed="false" hidden>课内选篇</button></div><div class="cm-reading-list"></div></section>' +
  '<div class="cm-corner-detail"><button type="button" class="btn btn-light btn-sm cm-corner-back">返回目录</button>' +
  '<article class="cm-ink-page" tabindex="0" aria-label="阅读正文"></article></div></div>';

function text(parent: HTMLElement, tag: string, value: string, style?: string) {
  const el = document.createElement(tag);
  if (style) el.className = style;
  el.textContent = value;
  parent.append(el);
  return el;
}

function showReading(page: HTMLElement, entry: Reading, shelf: string, className: string) {
  text(page, 'h3', entry.title);
  text(page, 'small', [entry.author, entry.stage, entry.curriculum].filter(Boolean).join(' · '));
  if (shelf === '名著导读') text(page, 'h4', '从这里读起');
  for (const paragraph of entry.paragraphs) {
    const p = text(page, 'p', paragraph, shelf === '古诗词' ? 'cm-verse' : '');
    if (entry.lang) p.lang = entry.lang;
  }
  if (entry.lang === 'en') {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'btn btn-dark btn-sm'; button.textContent = '打开领读窗口';
    page.append(button);
    const status = text(page, 'p', '', 'cm-hint');
    status.setAttribute('role', 'status');
    mountReadingLaunch(button, status, className, () => ({ title: entry.title, sentences: englishSentences(entry.paragraphs) }));
  }
  if (entry.question) {
    text(page, 'h4', '读后聊一聊');
    text(page, 'p', entry.question, 'cm-reading-question');
  }
  if (entry.clue) {
    const details = document.createElement('details');
    text(details, 'summary', '展开阅读提示');
    details.append(entry.clue);
    page.append(details);
  }
  if (entry.source) {
    const source = text(page, 'footer', '', 'cm-corner-source');
    const url = entry.source.url;
    if (url?.startsWith('https://')) {
      const link = document.createElement('a');
      link.href = url;
      link.textContent = entry.source.label + ' ↗';
      link.onclick = event => {
        event.preventDefault();
        void bridge().openExternal(url).catch(error => {
          let message = source.querySelector('[role="alert"]');
          if (!message) { message = document.createElement('span'); message.setAttribute('role', 'alert'); source.append(message); }
          message.textContent = errorMessage(error);
        });
      };
      source.append(link);
    } else source.textContent = entry.source.label;
  }
}

type Item = { shelf?: string; title: string; subtitle: string; entry?: Reading; file?: CornerFile };
export function mountCornerReader(host: HTMLElement, u: Upstream, cls: {id: string; name: string}, kind: CornerKind,
  collection: Record<string, Reading[]>, onTab?: (name: string) => void) {
  const desk = host.querySelector<HTMLElement>('.cm-reading-desk')!;
  const dialog = host.querySelector<HTMLElement>('.modal')!;
  dialog.setAttribute('aria-label', kind === 'reading' ? '图书角' : '英语角');
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const controls = Array.from(dialog.querySelectorAll<HTMLElement>('a[href], button, input, select, audio[controls], summary, [tabindex]'))
      .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length);
    const first = controls[0], last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  });
  const search = desk.querySelector('input')!;
  const list = desk.querySelector<HTMLElement>('.cm-reading-list')!;
  const count = desk.querySelector<HTMLElement>('.cm-reading-count')!;
  const curriculumFilter = desk.querySelector<HTMLButtonElement>('[data-curriculum-filter]')!;
  const page = desk.querySelector<HTMLElement>('article')!;
  const back = desk.querySelector<HTMLButtonElement>('.cm-corner-back')!;
  const add = host.querySelector<HTMLButtonElement>('[data-add-corner-files]')!;
  const message = host.querySelector<HTMLElement>('.cm-corner-message')!;
  const tabs = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-corner-tab]'));
  let shelf = '';
  let curriculumOnly = false;
  let disposeFile: (() => void) | undefined;
  let selected: HTMLButtonElement | undefined;

  const bar = host.querySelector<HTMLElement>('.cm-shelves')!;
  function keepTabVisible() {
    const active = tabs.find(tab => tab.dataset.cornerTab === shelf);
    if (!active || bar.scrollWidth <= bar.clientWidth) return;
    const bounds = bar.getBoundingClientRect(), item = active.getBoundingClientRect();
    if (item.left < bounds.left) bar.scrollLeft += item.left - bounds.left;
    else if (item.right > bounds.right) bar.scrollLeft += item.right - bounds.right;
  }
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(keepTabVisible);
  observer?.observe(bar);

  function selectTab(name: string, fileId?: string) {
    if (name === shelf && !fileId) return;
    disposeFile?.(); disposeFile = undefined;
    shelf = name;
    for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.cornerTab === shelf));
    keepTabVisible();
    desk.hidden = name !== featured && name !== filesTab && !Object.hasOwn(collection, name);
    desk.removeAttribute('data-detail');
    search.value = '';
    message.replaceChildren();
    curriculumFilter.hidden = !((name === '古诗词' || name === '文言文') && collection[name]?.some(entry => entry.curriculum));
    if (!desk.hidden) {
      search.placeholder = name === filesTab ? '搜索文件名' : name === featured ? '搜索全部书架' : '搜篇名、作者或正文';
      search.setAttribute('aria-label', search.placeholder);
      renderList(fileId);
    }
    onTab?.(name);
  }

  function renderList(fileId?: string) {
    disposeFile?.(); disposeFile = undefined;
    const query = search.value.trim().toLowerCase();
    const items: Item[] = shelf === filesTab
      ? cornerFiles(u, cls.id, kind).filter(file => file.name.toLowerCase().includes(query))
        .map(file => ({file, title:file.name, subtitle:file.name.split('.').pop()?.toUpperCase() || '文件'}))
      : (shelf === featured ? Object.keys(collection) : [shelf]).flatMap(category => {
        const entries = (collection[category] ?? [])
          .filter(entry => curriculumFilter.hidden || !curriculumOnly || !!entry.curriculum)
          .filter(entry => !query || [entry.title, entry.author, category, entry.curriculum || '', ...entry.paragraphs]
            .some(value => value.toLowerCase().includes(query)))
          .sort((a, b) => Number(!!b.stage && b.stage === u.S.settings.stage) - Number(!!a.stage && a.stage === u.S.settings.stage));
        const choices = shelf === featured && !query ? entries.slice(0, 1) : entries;
        return choices.map(entry => ({entry, shelf:category, title:entry.title, subtitle:shelf === featured ? category + ' · ' + entry.author
          : category === '古诗词' ? entry.author + ' · ' + entry.paragraphs[0] : entry.author}));
      });
    selected = undefined;
    list.replaceChildren();
    list.scrollTop = 0;
    page.replaceChildren();
    count.textContent = shelf === filesTab ? cls.name + ' · ' + items.length + ' 个文件' : items.length + (shelf === '名著导读' ? ' 本' : ' 篇');
    function show(item: Item, row: HTMLButtonElement, detail: boolean) {
      if (detail) {
        desk.setAttribute('data-detail', '');
        if (window.matchMedia?.('(max-width: 680px)').matches) back.focus({ preventScroll: true });
      }
      if (selected === row) return;
      disposeFile?.(); disposeFile = undefined;
      selected?.setAttribute('aria-pressed', 'false');
      if (selected) selected.tabIndex = -1;
      selected = row; row.tabIndex = 0; row.setAttribute('aria-pressed', 'true');
      page.replaceChildren();
      if (item.entry) showReading(page, item.entry, item.shelf || shelf, cls.name);
      if (item.file) {
        const file = item.file;
        disposeFile = mountCornerFile(page, file, async () => {
          await removeCornerFile(u, cls.id, kind, file.id);
          if (!desk.isConnected || shelf !== filesTab) return;
          renderList();
          desk.removeAttribute('data-detail');
          message.replaceChildren('已移出「' + file.name + '」。 ');
          const undo = document.createElement('button');
          undo.type = 'button'; undo.className = 'btn btn-light btn-sm'; undo.textContent = '撤销';
          message.append(undo); undo.focus({preventScroll:true});
          undo.onclick = async () => {
            undo.disabled = true;
            try {
              await restoreCornerFile(u, cls.id, kind, file);
              if (!desk.isConnected || shelf !== filesTab) return;
              message.replaceChildren('已放回「' + file.name + '」。');
              search.value = ''; renderList(file.id);
            } catch (err) { undo.disabled = false; message.prepend(errorMessage(err) + ' '); }
          };
        });
      }
      page.scrollTop = 0;
    }
    const rows = document.createDocumentFragment();
    let first: (() => void) | undefined;
    for (const item of items) {
      const b = document.createElement('button');
      b.type = 'button'; b.title = item.title; b.tabIndex = -1;
      b.setAttribute('aria-pressed', 'false');
      if (item.file) b.dataset.openFile = item.file.id;
      text(b, 'b', item.title); text(b, 'small', item.subtitle);
      b.onclick = () => show(item, b, true);
      b.onfocus = () => { if (selected !== b) show(item, b, false); };
      if (!first || (fileId && item.file?.id === fileId)) first = () => show(item, b, !!fileId);
      rows.append(b);
    }
    list.append(rows);
    if (first) first();
    else {
      const hint = query ? '没有找到匹配项，换个关键词试试。' :
        '点「添加文件」，把本班要用的课文、图片或录音放在这里。';
      text(list, 'p', hint, 'cm-corner-empty');
      text(page, 'p', query ? '没有匹配的资料。' : '本班还没有添加文件。');
    }
  }

  for (const tab of tabs) tab.onclick = () => selectTab(tab.dataset.cornerTab!);
  list.onkeydown = event => {
    const current = event.target;
    if (!(current instanceof HTMLButtonElement)) return;
    const row = event.key === 'ArrowDown' ? current.nextElementSibling : event.key === 'ArrowUp' ? current.previousElementSibling :
      event.key === 'Home' ? list.firstElementChild : event.key === 'End' ? list.lastElementChild : null;
    if (row instanceof HTMLButtonElement) { event.preventDefault(); row.focus(); }
  };
  back.onclick = () => { desk.removeAttribute('data-detail'); selected?.focus({preventScroll:true}); };
  curriculumFilter.onclick = () => {
    curriculumOnly = !curriculumOnly;
    curriculumFilter.setAttribute('aria-pressed', String(curriculumOnly));
    renderList();
  };
  search.oninput = () => { desk.removeAttribute('data-detail'); renderList(); };
  add.onclick = async () => {
    add.disabled = true; add.textContent = '添加中…'; message.replaceChildren();
    try {
      const {added, duplicates, issues} = await importCornerFiles(u, cls.id, kind);
      if (!desk.isConnected) return;
      if (added.length) selectTab(filesTab, added[0].id);
      const notes = [added.length && '已添加 ' + added.length + ' 个文件', duplicates && duplicates + ' 个文件已在本角', ...issues];
      message.textContent = notes.filter(Boolean).join('。');
    } catch (err) { if (desk.isConnected) message.textContent = errorMessage(err); }
    finally { add.disabled = false; add.textContent = '添加文件'; }
  };
  selectTab(tabs[0].dataset.cornerTab!);
  return () => { observer?.disconnect(); disposeFile?.(); };
}

export function readingCorner(u: Upstream) {
  const cls = u.curCls();
  if (!cls) return;
  let close: (() => void) | undefined;
  const opener = document.activeElement;
  u.UI.modal({title:'图书角', cls:'cm-modal cm-ink-dialog cm-library cm-corner-reader', noFocus:true, wide:true, foot:false,
    body:cornerTabs([featured, ...Object.keys(shelves)],'书架') + cornerDesk,
    mount(host: HTMLElement) {
      close = mountCornerReader(host, u, cls, 'reading', shelves);
      host.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({preventScroll:true});
    },
    onClose() { close?.(); if (opener instanceof HTMLElement || opener instanceof SVGElement) opener.focus({preventScroll:true}); },
  });
}
