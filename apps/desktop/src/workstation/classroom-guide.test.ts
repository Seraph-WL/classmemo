import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { classroomGuide } from './classroom-guide';
import type { Upstream } from './runtime';

let guide: ReturnType<typeof classroomGuide>;
afterEach(() => {
  guide?.dispose();
  document.body.replaceChildren();
});

function setup() {
  document.body.innerHTML = `<div id="app">
    <div id="stage"><svg><g data-sact="open-book" aria-label="打开图书角"><rect/></g></svg></div>
    <div id="dock"><div class="seg"></div></div>
    <div id="controls">
      <button data-cm="book-corner">图书角</button>
      <button data-cm="english-corner">英语角</button>
      <button data-cm="duty-roster">值日表</button>
      <button data-replay-guide>重看课堂提示</button>
    </div>
  </div>`;
  const u: Upstream = {
    UI: { page: 'class', closeModal: vi.fn() },
    Cls: { mode: 'daily', view: { fit: true } },
    S: { demo: true, settings: {} },
    save: vi.fn(), fitView: vi.fn(), isHr: () => true,
    curCls: () => ({ id: 'class', students: u.S.demo ? [{ id: 'student' }] : [] }),
  };
  guide = classroomGuide(u);
  guide.bindControls(document.getElementById('controls')!);
  guide.syncDock();
  return u;
}

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

it('tracks demo and real introductions separately and allows replay without repeated saves', () => {
  const u = setup();
  expect(screen.getByRole('status').textContent).toMatch(/1 \/ 3.*档案/);
  click('跳过');
  guide.syncDock();
  expect(screen.queryByRole('status')).toBeNull();
  u.S.demo = false;
  guide.syncDock();
  expect(screen.getByRole('status').textContent).toMatch(/1 \/ 3.*添加学生/);
  click('下一步');
  guide.syncDock();
  expect(screen.getByRole('status').textContent).toMatch(/2 \/ 3/);
  click('下一步');
  expect(screen.getByRole('status').textContent).toMatch(/3 \/ 3/);
  click('知道了');
  expect(u.S.settings.classroomGuideSeen).toEqual({ demo: true, workspace: true });
  click('重看课堂提示');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '下一步' }));
  click('跳过');
  expect(u.save).toHaveBeenCalledTimes(2);
});

it('filters shortcuts by role and removes pins and replay when switching to attendance', () => {
  const u = setup();
  click('跳过');
  for (const name of [/^固定图书角/, /^固定英语角/, /^固定值日表/]) click(name);
  const pins = () => within(screen.getByRole('group', { name: '常用角落' })).getAllByRole('button');
  expect(pins().map(button => button.dataset.act)).toEqual(['cm-room-book', 'cm-room-english', 'duty-open']);
  u.isHr = () => false;
  guide.syncDock();
  expect(pins().map(button => button.textContent)).toEqual(['图书角', '英语角']);
  click('取消固定图书角');
  expect(pins().map(button => button.textContent)).toEqual(['英语角']);
  click('重看课堂提示');
  u.Cls.mode = 'att';
  guide.syncDock();
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.queryByRole('group', { name: '常用角落' })).toBeNull();
  u.Cls.mode = 'daily';
  guide.syncDock();
  expect(screen.queryByRole('status')).toBeNull();
  expect(pins()).toHaveLength(1);
});

it('labels hovered and focused fixtures outside the projected SVG and suppresses hints during drags', () => {
  const u = setup();
  const item = document.querySelector('#stage g')!;
  fireEvent.pointerOver(item.firstElementChild!);
  expect(item.hasAttribute('data-cm-hint')).toBe(true);
  expect(screen.getByRole('tooltip').textContent).toBe('打开图书角');
  expect(screen.getByRole('tooltip').closest('svg')).toBeNull();
  fireEvent.pointerDown(item);
  u.Cls.down = true;
  fireEvent.pointerOver(item);
  expect(screen.queryByRole('tooltip')).toBeNull();
  u.Cls.down = false;
  fireEvent.focusIn(item);
  expect(screen.getByRole('tooltip')).toBeTruthy();
  fireEvent.keyDown(item, { key: 'Escape' });
  expect(item.hasAttribute('data-cm-hint')).toBe(false);
  guide.dispose();
  fireEvent.pointerOver(item);
  expect(screen.queryByRole('tooltip')).toBeNull();
});
