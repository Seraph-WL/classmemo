import { afterEach, expect, it, vi } from 'vitest';
import type { Assignment } from '@classmemo/shared';
import { homeworkCopyText, installHomeworkCopy } from './homework-copy';

const students = [
  { id:'a', no:'10', name:'张小梅' },
  { id:'b', no:'02', name:'欧阳明' },
  { id:'c', no:'03', name:'林朵朵' },
  { id:'d', no:'', name:'王晓东' },
  { id:'e', no:'11', name:'蓝晓敏' },
];
const hw: Assignment = { id:'reading', cid:'class', title:'阅读', date:'2026-12-01',
  st:{ a:'miss', b:'miss', c:'redo', d:'miss', removed:'miss' } };
afterEach(() => {
  document.body.replaceChildren();
  localStorage.removeItem('classmemo.homework.copyFormat');
});

it('copies the two lists independently and uses only a count for unchecked and missing numbers', () => {
  const missing = homeworkCopyText('三班', students, hw, 'miss', 'number');
  expect(missing).toContain('未交（3 人） 02、10');
  expect(missing).toContain('1 人学号缺失或重复');
  expect(missing).toContain('另有 1 人未登记');
  expect(missing).not.toMatch(/张|欧阳|林|王|蓝|订正|全部已交/);
  const redo = homeworkCopyText('三班', students, hw, 'redo', 'name');
  expect(redo).toContain('需订正（1 人） 林朵朵');
  expect(redo).not.toMatch(/张|欧阳|王|蓝|未交/);
});

it('abbreviates compound surnames, never prints full names in surname mode, and flags ambiguous IDs', () => {
  const roster = [...students, { id:'extra', no:'10', name:'张' }];
  const numbered = homeworkCopyText('三班', roster, hw, 'miss', 'number');
  expect(numbered).toContain('2 人学号缺失或重复');
  expect(numbered).not.toMatch(/张|10|王晓东/);
  const abbreviated = homeworkCopyText('三班', roster, { ...hw, st:{...hw.st, extra:'miss'} }, 'miss', 'surname');
  expect(abbreviated).toContain('欧阳同学');
  expect(abbreviated).toContain('某同学');
  expect(abbreviated).not.toMatch(/小梅|欧阳明|晓东|林朵朵|蓝晓敏/);
});

it('does not claim all handed in for empty, partially registered, or wholly unregistered rosters', () => {
  expect(homeworkCopyText('三班', [], hw, 'miss', 'name')).toContain('班级还没有学生');
  const incomplete: Assignment['st'][] = [{}, { a:'ok' }];
  for (const st of incomplete) {
    const text = homeworkCopyText('三班', students, {...hw, st}, 'miss', 'name');
    expect(text).toContain('未登记');
    expect(text).not.toMatch(/全部已交|张|欧阳|林|王|蓝/);
  }
});

it('keeps private preferences across mounts, resets full names on reopen and rejects stale assignments', () => {
  const previous = vi.fn();
  const u = {
    UI: { page:'homework', act:{ 'hw-copy-miss': previous } as Record<string, (button:HTMLButtonElement) => void> },
    Hw: { sel:'reading' },
    hwById: (id:string) => ({ ...hw, id }),
    hwCount: () => ({ miss:3, redo:1 }),
    clsById: () => ({ name:'三班', students }),
    copyText: vi.fn(),
  };
  const tools = installHomeworkCopy(u);
  document.body.innerHTML = tools.toolbar(hw) + tools.toolbar(hw);
  const menus = document.querySelectorAll('[popover]');
  expect(menus[0].id).not.toEqual(menus[1].id);
  const field = (key: string) => document.querySelector<HTMLButtonElement>(`[data-format="${key}"]`)!;
  const change = (key: string) => u.UI.act['cm-hw-copy-format'](field(key));
  expect(field('number').getAttribute('aria-pressed')).toBe('true');
  change('surname');
  tools.dispose();
  const fresh = installHomeworkCopy(u);
  document.body.innerHTML = fresh.toolbar(hw);
  const menu = document.querySelector<HTMLElement>('[popover]')!;
  menu.hidePopover = vi.fn();
  const open = () => menu.dispatchEvent(Object.assign(new Event('beforetoggle', { cancelable:true }), {newState:'open'}));
  open();
  expect(field('surname').getAttribute('aria-pressed')).toBe('true');
  expect(menu.querySelector('[data-copy-count="miss"]')?.textContent).toBe('3 人');
  const button = document.querySelector<HTMLButtonElement>('[data-act="hw-copy-miss"]')!;
  change('name');
  u.UI.act['hw-copy-miss'](button);
  expect(u.copyText).toHaveBeenCalledWith(expect.stringContaining('欧阳明'));
  expect(menu.hidePopover).toHaveBeenCalled();
  open();
  u.UI.act['hw-copy-miss'](button);
  expect(u.copyText).toHaveBeenLastCalledWith(expect.stringContaining('欧阳同学'));
  u.Hw.sel = 'another';
  expect(open()).toBe(false);
  u.UI.act['hw-copy-miss'](button);
  expect(u.copyText).toHaveBeenCalledTimes(2);
  fresh.dispose();
  expect(u.UI.act['hw-copy-miss']).toBe(previous);
});
