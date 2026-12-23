import { afterEach, expect, it, vi } from 'vitest';
import { boardFrames, entitiesToWorkbench, workbenchToEntities } from '@classmemo/shared';
import { installInkClassActions } from './ink-class-actions';
import type { Upstream } from './runtime';

let restore: (() => void) | undefined;
afterEach(() => {
  restore?.();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function scene() {
  document.body.innerHTML = '<div id="stage"><svg><g class="cm-ink-board" data-sact="cm-board-toggle" tabindex="0"><rect/></g>' +
    '<g data-sact="cm-board-edit" tabindex="0"></g><g data-sact="cm-room-book" tabindex="0"></g>' +
    '<g data-sact="cm-room-english" tabindex="0"></g><g class="seat"></g></svg></div><div id="modalHost"></div>';
  const classes = [{ id: 'a', name: '一班', students: [] }, { id: 'b', name: '二班', students: [] }];
  const u: Upstream = {
    S: { classes, settings: { cur: 'a' } },
    curCls: () => classes.find(c => c.id === u.S.settings.cur),
    UI: {
      act: {}, toast: vi.fn(), hideCard: vi.fn(),
      modal(options: Upstream) {
        u.UI.closeModal();
        const host = document.querySelector('#modalHost')!;
        host.innerHTML = '<div class="modal cm-modal"><div class="modal-body">' + options.body + '</div></div>';
        u.UI.modalCtx = options;
        options.mount?.(host);
      },
      closeModal() { document.querySelector('#modalHost')!.replaceChildren(); u.UI.modalCtx?.onClose?.(); u.UI.modalCtx = null; },
    },
    save: vi.fn(), drawScene: vi.fn(),
  };
  restore = installInkClassActions(u);
  return u;
}
function keyboard(key: string, target: string) {
  document.querySelector(target)!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key, cancelable: true }));
}
function pointer(target: Element, type: string, x: number) {
  const event = new MouseEvent(type, { clientX: x, bubbles: true, cancelable: true });
  Object.defineProperty(event, 'pointerId', { value: 2 });
  target.dispatchEvent(event);
}

it('round trips each class board through the workstation projection including cleared fields', async () => {
  const u = scene();
  keyboard('Enter', '[data-sact="cm-board-edit"]');
  const fields = document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('#modalHost input, #modalHost textarea');
  expect(fields).toHaveLength(3);
  fields[0].value = '<窗外>';
  fields[1].value = '';
  fields[2].value = '写两句观察\n留意声音。';
  document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
  keyboard(' ', '.cm-ink-board');
  const projected = await workbenchToEntities(u.S, {}, []);
  const entities = [...projected.values()].map(row => ({...row, revision: 1, updatedAt: ''}));
  const restored = entitiesToWorkbench({}, entities);
  expect(restored.classes[0].cmChalkboard).toEqual({ left: '<窗外>', right: '', screen: '写两句观察\n留意声音。', open: true });
  expect(restored.classes[1].cmChalkboard).toBeUndefined();
});

it('does not apply a previous class draft after switching class', () => {
  const u = scene();
  keyboard('Enter', '[data-sact="cm-board-edit"]');
  const form = document.querySelector('form');
  expect(form).toBeTruthy();
  u.S.settings.cur = 'b';
  form!.dispatchEvent(new Event('submit', {cancelable:true}));
  expect(u.S.classes.every((c: Upstream) => !c.cmChalkboard)).toBe(true);
  expect(u.save).not.toHaveBeenCalled();
});

it('slides either way from the seam, cancels cleanly, and leaves seat drags to the stage', () => {
  const u = scene(), board = document.querySelector<SVGElement>('.cm-ink-board')!;
  vi.spyOn(board, 'getBoundingClientRect').mockReturnValue({left:0, width:200} as DOMRect);
  const stageDown = vi.fn();
  document.querySelector('#stage')!.addEventListener('pointerdown', stageDown);
  pointer(board, 'pointerdown', 100);
  pointer(board, 'pointermove', 64);
  expect(Number(board.style.getPropertyValue('--cm-board-progress'))).toBeGreaterThan(.5);
  pointer(board, 'pointercancel', 64);
  expect(u.save).not.toHaveBeenCalled();
  expect(board.style.getPropertyValue('--cm-board-progress')).toBe('0');
  pointer(board, 'pointerdown', 100);
  pointer(board, 'pointermove', 133);
  pointer(board, 'pointerup', 133);
  expect(u.curCls().cmChalkboard.open).toBe(true);
  expect(stageDown).not.toHaveBeenCalled();
  pointer(document.querySelector('.seat')!, 'pointerdown', 200);
  expect(stageDown).toHaveBeenCalledOnce();
});

it('opens a readable passage and changes both its title and text when choosing another story', () => {
  scene();
  keyboard('Enter', '[data-sact="cm-room-book"]');
  const paragraphs = () => document.querySelector('article')?.textContent ?? '';
  const first = paragraphs();
  expect(first).toContain('春眠不觉晓');
  document.querySelectorAll<HTMLButtonElement>('.cm-reading-list button')[1].click();
  expect(paragraphs()).not.toBe(first);
  expect(paragraphs().length).toBeGreaterThan(30);
});

it('finds anthology texts by line and resets the shelf after an empty search', () => {
  scene();
  keyboard('Enter', '[data-sact="cm-room-book"]');
  const search = document.querySelector<HTMLInputElement>('.cm-reading-desk input')!;
  const find = (q: string) => {search.value=q;search.dispatchEvent(new Event('input'));};
  find('明月几时有');
  expect(document.querySelector('article')?.textContent).toContain('苏轼');
  find('此处没有这一个篇名');
  expect(document.querySelector('.cm-reading-list button')).toBeNull();
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('.cm-shelves button')];
  tabs.find(b=>b.textContent==='文言文')!.click();
  find('不亦说乎');
  expect(document.querySelector('article')?.textContent).toContain('学而篇');
  tabs.find(b=>b.textContent==='名著导读')!.click();
  expect(document.querySelector('article')?.textContent).toContain('从这里读起');
});

it('filters classroom selections across poetry and prose and keeps the current school stage first', () => {
  const u = scene();
  u.S.settings.stage = '初中';
  keyboard('Enter', '[data-sact="cm-room-book"]');
  const filter = document.querySelector<HTMLButtonElement>('[data-curriculum-filter]')!;
  const titles = () => [...document.querySelectorAll('.cm-reading-list b')].map(node => node.textContent);
  const tab = (name: string) => document.querySelector<HTMLButtonElement>('[data-corner-tab="' + name + '"]')!.click();
  expect(titles()).toHaveLength(5);
  expect(document.querySelector('[data-corner-tab="书架精选"]')?.getAttribute('aria-pressed')).toBe('true');
  tab('古诗词');
  const all = titles();
  expect(filter.hidden).toBe(false);
  filter.click();
  expect(titles().length).toBeLessThan(all.length);
  expect(titles()).toContain('静夜思');
  expect(document.querySelector('article small')!.textContent).toContain('初中');
  tab('文言文');
  expect(titles()).toContain('诫子书');
  expect(titles()).not.toContain('学而篇');
  tab('名著导读');
  expect(filter.hidden).toBe(true);
  expect(titles()).toContain('西游记');
  tab('古诗词'); filter.click();
  expect(titles()).toEqual(all);
});

it('pairs each reading with a prompt and each English scene with a role-play task', () => {
  const u = scene();
  keyboard('Enter', '[data-sact="cm-room-book"]');
  [...document.querySelectorAll<HTMLButtonElement>('.cm-shelves button')].find(b => b.textContent==='共读短文')!.click();
  document.querySelectorAll<HTMLButtonElement>('.cm-reading-list button')[3].click();
  expect(document.querySelector('.cm-reading-question')?.textContent).toContain('叶脉');
  const hint = document.querySelector<HTMLDetailsElement>('article details')!;
  hint.querySelector('summary')!.click();
  expect(hint.open).toBe(true);
  expect(hint.textContent).toContain('叶柄');
  u.UI.closeModal();
  keyboard('Enter', '[data-sact="cm-room-english"]');
  const picker = document.querySelector<HTMLSelectElement>('[data-dialogue]')!;
  picker.selectedIndex = 2;
  picker.dispatchEvent(new Event('change'));
  expect(document.querySelector('[lang="en"]')?.textContent).toContain('globe');
  expect(document.querySelector('.cm-english-task')?.textContent).toContain('陆地');
  document.querySelector<HTMLButtonElement>('[data-cm="flip"]')!.click();
  expect(document.querySelector('[lang="en"]')?.textContent).toContain('ocean');
});

it('reads the currently visible side only after pressing play and stops on close', () => {
  const u = scene(), speak = vi.fn(), cancel = vi.fn();
  vi.stubGlobal('speechSynthesis', { getVoices: () => [], speak, cancel });
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(public text: string) {} });
  keyboard('Enter', '[data-sact="cm-room-english"]');
  const play = document.querySelector<HTMLButtonElement>('[data-cm="speak"]');
  expect(play).toBeTruthy();
  expect(speak).not.toHaveBeenCalled();
  play!.click();
  const first = speak.mock.calls[0][0];
  expect(first.lang).toMatch(/^en/);
  document.querySelector<HTMLButtonElement>('[data-cm="flip"]')!.click();
  expect(cancel).toHaveBeenCalledOnce();
  play!.click();
  expect(speak.mock.calls[1][0].text).not.toBe(first.text);
  u.UI.closeModal();
  expect(cancel).toHaveBeenCalledTimes(2);
});

it('saves only explicit chalkboard edits and never the private daily notes', () => {
  const u = scene();
  u.boardData = () => ({
    leftTitle: '今日课程', leftItems: [{t:'一 数学'}], rightLines: ['班主任随记'],
    screenTop: '本节数学', days: 10, countText: '距下课', unit: '分钟',
  });
  keyboard(' ', '.cm-ink-board');
  expect(u.curCls().cmChalkboard).toEqual({left:'',right:'',screen:'',open:true});
  expect(u.save).toHaveBeenCalledOnce();
  expect(u.save).toHaveBeenCalledWith(true);
  keyboard('Enter', '[data-sact="cm-board-edit"]');
  const left = document.querySelector<HTMLInputElement>('[name=left]')!;
  left.value = '解答步骤';
  document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
  expect(u.curCls().cmChalkboard).toEqual({left:'解答步骤',right:'',screen:'',open:true});
  keyboard('Enter', '[data-sact="cm-board-edit"]');
  expect(document.querySelector<HTMLInputElement>('[name=left]')?.value).toBe('解答步骤');
  expect(document.querySelector<HTMLInputElement>('[name=right]')?.value).toBe('');
  expect(document.querySelector<HTMLInputElement>('[name=screen]')?.value).toBe('');
});

it('renders the local lesson and timer in both orientations and excludes them from offline pages', async () => {
  const { inkBoard } = await import('./ink-board');
  const automatic = { leftTitle: '今日课程', leftItems: [{t:'上午数学', st:'now'}], leftAct: 'ctt-open', rightTitle: '今日事项',
    rightLines: ['班主任私记'], rightAct: 'duty-open', screenTop: '课堂计时', days:'04:59', unit:' ' };
  for (const flip of [false, true]) {
    const layout = { W:800, FRONT:225, flip };
    document.body.innerHTML = '<svg>' + inkBoard(layout, { board: automatic }) + '</svg>';
    expect(document.body.textContent).toContain('上午数学');
    expect(document.querySelector('.scr-num')?.textContent).toBe('04:59');
    expect(document.querySelector('[data-sact="ctt-open"]')).toBeTruthy();
    const offline = {className:'课堂合作',date:'2026-12-23',theme:'chalk' as const,hideScores:true,
      day:{periods:[],assignments:[],duty:[],deadline:0}, board:automatic, flip};
    document.body.innerHTML = boardFrames(offline).map(frame => frame.html).join('');
    expect(document.body.textContent).toContain('课堂合作');
    expect(document.body.textContent).not.toMatch(/上午数学|班主任私记|04:59/);
    expect(document.querySelector('[data-sact],[data-act],[tabindex]')).toBeNull();
  }
});

it('opens the original timetable action from its drawn board control with the keyboard', async () => {
  const { inkBoard } = await import('./ink-board');
  const u = scene();
  const timetable = vi.fn();
  u.UI.act['ctt-open'] = timetable;
  document.querySelector('#stage svg')!.innerHTML = inkBoard({W:800, FRONT:225, flip:false}, {board:{leftAct:'ctt-open'}});
  keyboard('Enter', '.cm-board-shortcut[data-sact="ctt-open"]');
  expect(timetable).toHaveBeenCalledOnce();
});

it('edits the selected sliding leaf, operates the drawn handles, and opens tasks from the fixed chalkboard', async () => {
  const { inkBoard } = await import('./ink-board');
  const u = scene(), svg = document.querySelector('#stage svg')!;
  svg.innerHTML = inkBoard({W:800, FRONT:225, flip:false}, {board:{rightTitle:'待办',rightAct:'cm-todos'}});
  keyboard('Enter', '.cm-panel-right [data-sact="cm-write-right"]');
  expect(document.activeElement?.getAttribute('name')).toBe('right');
  u.UI.closeModal();
  const assembly = svg.querySelector<SVGGElement>('.cm-ink-board')!;
  vi.spyOn(assembly, 'getBoundingClientRect').mockReturnValue({left:0,width:320} as DOMRect);
  const handle = svg.querySelector('.cm-panel-left .cm-board-handle')!;
  pointer(handle,'pointerdown',155);
  pointer(handle,'pointermove',88);
  pointer(handle,'pointerup',88);
  expect(assembly.style.getPropertyValue('--cm-board-progress')).toBe('1');
  keyboard(' ','.cm-panel-right .cm-board-handle');
  expect(u.curCls().cmChalkboard.open).toBe(false);
  u.UI.act['cm-todos'] = vi.fn();
  keyboard('Enter','.cm-fixed-panels [data-sact="cm-todos"]');
  expect(u.UI.act['cm-todos']).toHaveBeenCalledOnce();
});

it('opens the period ranking for the current class with escaped student names', () => {
  const u = scene();
  u.curCls().students = [{id:'a1',name:'<小云>'}];
  const t = Date.now();
  u.S.points = [{cid:'a',sid:'a1',d:4,t,r:'主动提问'}, {cid:'a',sid:'a1',d:-1,t,r:'作业迟交'},
    {cid:'b',sid:'a1',d:3,t,r:'其他班记录'}, {cid:'a',sid:'a1',d:2,t:0,r:'往年记录'}];
  document.querySelector('#stage svg')!.innerHTML = '<g data-sact="cm-honors-month" tabindex="0"></g>';
  keyboard('Enter','[data-sact="cm-honors-month"]');
  expect(u.UI.modalCtx.title).toBe('本月之星');
  expect(document.querySelector('.cm-honors-list summary')?.textContent?.replace(/\s/g,'')).toBe('1<小云>+3');
  const entries = [...document.querySelectorAll('.cm-point-entry')].map(el=>el.textContent);
  expect(entries).toHaveLength(2);
  expect(entries.join(' ')).toMatch(/主动提问\+4/);
  expect(entries.join(' ')).toContain('作业迟交-1');
});

it('opens a full monthly birthday list and respects the teacher display setting', () => {
  const u = scene();
  u.isHr = () => true;
  u.monthBirthdays = () => [{name:'小云',date:'12月9日'}];
  u.UI.act['cm-wall-roster']();
  expect(u.UI.modalCtx.title).toBe('本月寿星');
  expect(document.querySelector('.cm-honors-list li')?.textContent).toBe('小云12月9日');
  u.UI.closeModal();
  u.S.settings.classroom = {birthdays:false};
  u.UI.act['cm-wall-roster']();
  expect(u.UI.modalCtx).toBeNull();
});
