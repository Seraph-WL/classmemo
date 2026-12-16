import { homeworkLabels, isMark, type Assignment, type RosterStudent } from '@classmemo/shared';
import { escapeMarkup as esc } from './classroom-model';
import type { Upstream } from './runtime';

type ListKind = 'miss' | 'redo';
const formats = { number: '仅学号', surname: '仅姓氏', name: '完整姓名' };
type Format = keyof typeof formats;
const preference = 'classmemo.homework.copyFormat';
const compound = new Set('欧阳 司马 上官 夏侯 诸葛 东方 皇甫 尉迟 公孙 慕容 司徒 司空 令狐 轩辕 长孙 司寇 南宫 闻人 鲜于 端木 仲孙 申屠 西门 独孤 宇文 澹台 太史 赫连 公羊 费莫 百里 呼延'.split(' '));
const order = new Intl.Collator('zh-CN', { numeric: true });

function surname(name: string) {
  const letters = Array.from(name);
  if (letters.length < 2) return '某同学';
  const firstTwo = letters.slice(0, 2).join('');
  return (letters.length > 2 && compound.has(firstTwo) ? firstTwo : letters[0]) + '同学';
}

export function homeworkCopyText(className: string, students: readonly RosterStudent[], hw: Assignment, kind: ListKind, format: Format) {
  const registered = students.filter(s => hw.st[s.id] && isMark(hw.st[s.id]));
  const pending = students.length - registered.length;
  const people = registered.filter(s => hw.st[s.id] === kind);
  const label = homeworkLabels[kind];
  const lines = [`【${className} · ${hw.title}】`];
  if (!students.length) return lines[0] + '\n班级还没有学生。';
  if (!people.length) lines.push(pending ? `已登记的学生中暂无${label}记录。` : `本次作业无人${label}。`);
  else {
    const number = (s: RosterStudent) => String(s.no ?? '').trim();
    const numbers = new Map<string, number>();
    for (const s of students) numbers.set(number(s), (numbers.get(number(s)) ?? 0) + 1);
    const ids = people.sort((a,b) => order.compare(number(a), number(b))).map(s => {
      if (format === 'name') return s.name.trim();
      if (format === 'surname') return surname(s.name.trim());
      const no = number(s);
      return no && numbers.get(no) === 1 ? no : '';
    }).filter(Boolean);
    lines.push(`${label}（${people.length} 人）` + (ids.length ? ' ' + ids.join('、') : ''));
    const skipped = people.length - ids.length;
    if (skipped) lines.push(`其中 ${skipped} 人${format === 'name' ? '姓名缺失' : '学号缺失或重复'}，请单独核对。`);
  }
  if (pending) lines.push(`另有 ${pending} 人未登记，未计入名单。`);
  return lines.join('\n');
}

export function installHomeworkCopy(u: Upstream) {
  // A complete name is an explicit choice for this copy only.
  let preferred: Format = 'number';
  try { if (localStorage.getItem(preference) === 'surname') preferred = 'surname'; } catch { /* Session only. */ }
  let serial = 0;
  const previous = u.UI.act['hw-copy-miss'];
  const controller = new AbortController();
  const capture = { capture: true, signal: controller.signal };
  let openMenu: HTMLElement | undefined;

  function source(menu: HTMLElement) {
    if (!menu.isConnected) return;
    const hw: Assignment | undefined = u.UI.page === 'class' && u.Cls.mode === 'hw' ? u.curHw(u.curCls()) :
      u.UI.page === 'homework' ? u.hwById(u.Hw.sel) : undefined;
    if (!hw || hw.id !== menu.dataset.id || hw.cid !== menu.dataset.cid) return;
    const cls = u.clsById(hw.cid);
    if (!cls || (u.UI.page === 'class' && u.curCls()?.id !== hw.cid)) return;
    return { hw, cls };
  }
  function select(menu: HTMLElement, format: Format) {
    for (const button of menu.querySelectorAll<HTMLButtonElement>('[data-format]')) {
      button.setAttribute('aria-pressed', String(button.dataset.format === format));
    }
    menu.querySelector('[data-copy-note]')!.textContent = format === 'name'
      ? '仅本次使用完整姓名，请确认接收人。' : '只复制全班已登记的学生。';
  }
  document.addEventListener('beforetoggle', event => {
    const menu = event.target;
    if (!(menu instanceof HTMLElement) || !menu.matches('.cm-hw-copy-menu')) return;
    if ((event as ToggleEvent).newState !== 'open') {
      if (openMenu === menu) openMenu = undefined;
      return;
    }
    const current = source(menu);
    if (!current) { event.preventDefault(); return; }
    openMenu = menu;
    const counts = u.hwCount(current.hw);
    select(menu, preferred);
    for (const kind of ['miss', 'redo'] as const)
      menu.querySelector(`[data-copy-count="${kind}"]`)!.textContent = counts[kind] + ' 人';
  }, capture);
  document.addEventListener('focusin', event => {
    if (openMenu?.isConnected && event.target instanceof Node &&
        event.target !== openMenu.previousElementSibling && !openMenu.contains(event.target)) {
      openMenu.hidePopover();
    }
  }, capture);
  // The native popover owns Escape. Do not dismiss the roster behind it.
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && openMenu?.isConnected) event.stopPropagation();
  }, capture);
  u.UI.act['cm-hw-copy-format'] = (button: HTMLButtonElement) => {
    const menu = button.closest<HTMLElement>('.cm-hw-copy-menu');
    const format = button.dataset.format as Format;
    if (!menu || !Object.hasOwn(formats, format)) return;
    select(menu, format);
    if (format === 'name') return;
    preferred = format;
    try { localStorage.setItem(preference, format); } catch { /* Session only. */ }
  };
  function copy(button: HTMLButtonElement, kind: ListKind) {
    const menu = button.closest<HTMLElement>('.cm-hw-copy-menu');
    const current = menu && source(menu);
    if (!menu || !current) return;
    const format = menu.querySelector<HTMLElement>('[data-format][aria-pressed=true]')?.dataset.format as Format;
    if (!Object.hasOwn(formats, format)) return;
    u.copyText(homeworkCopyText(current.cls.name, current.cls.students, current.hw, kind, format));
    menu.hidePopover();
  }
  u.UI.act['hw-copy-miss'] = (button: HTMLButtonElement) => copy(button, 'miss');
  u.UI.act['cm-hw-copy-redo'] = (button: HTMLButtonElement) => copy(button, 'redo');
  return {
    toolbar(hw: Assignment) {
      const id = 'cm-hw-copy-' + ++serial;
      const options = Object.entries(formats).map(([key, label]) =>
        `<button type="button" data-act="cm-hw-copy-format" data-format="${key}" aria-pressed="${key === preferred}">${label}</button>`).join('');
      return `<div class="cm-hw-copy">
        <button type="button" class="btn btn-sm btn-light" popovertarget="${id}" aria-haspopup="dialog">复制名单<svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="m4 6 4 4 4-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
        <div id="${id}" popover="auto" role="dialog" aria-label="复制全班已登记名单" class="cm-hw-copy-menu" data-id="${esc(hw.id)}" data-cid="${esc(hw.cid)}">
          <div role="group" aria-label="复制名单格式">${options}</div>
          <button type="button" data-act="hw-copy-miss" autofocus>复制未交名单<span data-copy-count="miss"></span></button>
          <button type="button" data-act="cm-hw-copy-redo">复制需订正名单<span data-copy-count="redo"></span></button>
          <small role="status" data-copy-note></small>
        </div>
      </div>`;
    },
    dispose() {
      controller.abort();
      if (previous) u.UI.act['hw-copy-miss'] = previous;
      else delete u.UI.act['hw-copy-miss'];
      delete u.UI.act['cm-hw-copy-redo'];
      delete u.UI.act['cm-hw-copy-format'];
    },
  };
}
