import { errorMessage } from '../api';
import type { Upstream } from './runtime';
import './student-growth.css';

export type StudentSection = 'records' | 'comments' | 'scores';

// Keep the original form controls so date selection, keyboard submission and
// the same write path continue to work in the homeroom teacher's drawer.
function compactForm(body: HTMLElement) {
  const form = body.querySelector<HTMLElement>('#recText')?.closest<HTMLElement>('.panel');
  const submit = form?.querySelector<HTMLButtonElement>('button[data-act="rec-add"]');
  const fields = form?.querySelectorAll<HTMLElement>('.field');
  if (!form || !submit || fields?.length !== 3) return;
  form.classList.add('cm-growth-add');
  form.setAttribute('role', 'group');
  form.setAttribute('aria-label', '新增记录');
  form.style.removeProperty('margin-top');
  for (const field of fields) {
    const label = field.querySelector('label');
    const control = field.querySelector('input, select');
    if (label && control?.id) label.htmlFor = control.id;
  }
  form.replaceChildren(...fields, submit);
  return form;
}

export function mountStudentGrowthTab(u: Upstream, sid: string, requested: string | undefined, resolveId: () => Promise<string | undefined>) {
  const tabs = document.querySelector<HTMLElement>('#drawerHost .drawer > .tabs');
  const body = document.querySelector<HTMLElement>('#drawerHost #drBody');
  if (!tabs || !body || u.UI.drawerSid !== sid) return;
  let tab = tabs.querySelector<HTMLButtonElement>('[data-tab="records"]');
  if (!tab) {
    tab = document.createElement('button');
    tab.type = 'button';
    Object.assign(tab.dataset, {act:'dr-tab', tab:'records', sid});
    tabs.insertBefore(tab, tabs.querySelector('[data-tab="comments"]'));
  }
  tab.textContent = '成长与观察';
  // The upstream subject teacher drawer falls back to its overview when
  // asked for records. Restore the requested tab before attaching its feed.
  if (requested === 'records') u.Stu.tab = 'records';
  const section = u.Stu.tab;
  for (const button of tabs.querySelectorAll('button')) {
    const current = button.dataset.tab === section;
    button.classList.toggle('on', current);
    if (current) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (section !== 'records' && section !== 'comments' && section !== 'scores') return;
  const slot = document.createElement('section');
  slot.className = 'cm-student-slot';
  slot.dataset.studentSection = section;
  slot.textContent = section === 'records' ? '正在读取成长时间线…' : section === 'comments' ? '正在读取阶段小结…' : '正在读取考试评语与错题…';
  if (section === 'records') {
    const form = compactForm(body);
    body.replaceChildren(...(form ? [form] : []), slot);
  } else if (section === 'comments' && body.firstElementChild) {
    body.firstElementChild.after(slot);
  } else body.append(slot);
  void resolveId().then(id => {
    if (!id) throw Error('找不到这位学生，请刷新后重试。');
    if (slot.isConnected && u.UI.drawerSid === sid && u.Stu.tab === section) slot.dataset.studentTimeline = id;
  }).catch(error => { slot.textContent = errorMessage(error); });
}
