import { openClassBoard } from './class-board';
import { installLessonTimer } from './class-timer';
import { classroomGuide } from './classroom-guide';
import { installClassSwitcher } from './class-switcher';
import { classroomHonors } from './ink-honors';
import { classroomDailyRail, refreshClassroomRail } from './daily-rail';
import { inkLayout, inkScene } from './ink-room';
import { installInkClassActions, readInkBoard } from './ink-class-actions';
import { maxClassroomSideSpace, type DesktopBridge } from '@classmemo/shared';
import { errorMessage } from '../api';
import type { Upstream } from './runtime';
import { action, birthdayDialog, button, feedbackDialog, history, historyRow, refreshPrivate, shareObservationButton, editObservation, type SaveObservationText } from './classroom-dialogs';
import { escapeMarkup as esc, preferences, studentClass, subjectPraiseContext, undoPraise, type Praise } from './classroom-model';

const toolsIcon = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M4 8h9m4 0h3M4 16h3m4 0h9"/><circle cx="15" cy="8" r="2"/><circle cx="9" cy="16" r="2"/></svg>';

export function installClassroom(u: Upstream, bridge: DesktopBridge, saveObservation?: SaveObservationText): () => void {
  const ui = u.UI, restore: (() => void)[] = [];
  const timers = installLessonTimer(u);
  restore.push(timers.dispose);
  function activeBoard() {
    const board = readInkBoard(u.curCls()), current = timers.current();
    return current ? { ...board, open: current.boardOpen } : board;
  }
  if (u.ART) {
    const art = u.ART;
    const oldLayout = art.layout, oldScene = art.scene;
    art.layout = inkLayout;
    art.scene = (data: Parameters<typeof inkScene>[0]) => inkScene({ ...data, honors: classroomHonors(u.curCls(), u.S.points), chalkboard: activeBoard(), timer: timers.timer() }, {
      layout: (...args) => art.layout(...args),
      studentFigure: (...args) => art.studentFigure(...args),
      studentFront: (...args) => art.studentFront(...args),
      teacherFigure: (...args) => art.teacherFigure(...args),
      teacherBack: (...args) => art.teacherBack(...args),
      groupColor: group => art.groupColor(group),
    });
    restore.push(() => { art.layout = oldLayout; art.scene = oldScene; });
  }
  restore.push(installInkClassActions(u, timers.current));
  const guide = classroomGuide(u);
  restore.push(guide.dispose);
  let date = new Date().toDateString();
  function hook(target: Upstream, key: string, wrap: (old: (...args: any[]) => any) => (...args: any[]) => any) {
    const old = target?.[key];
    if (typeof old !== 'function') return;
    target[key] = wrap(old.bind(target));
    restore.push(() => { target[key] = old; });
  }
  function addAction(key: string, fn: (el: HTMLElement) => void) {
    ui.act[key] = fn;
    restore.push(() => { delete ui.act[key]; });
  }
  function roomBounds(stage: HTMLElement) {
    const frame = stage.getBoundingClientRect();
    let top = frame.top + 6, bottom = frame.bottom - 6;
    for (const bar of stage.parentElement!.querySelectorAll('#clsBar, .top-tools, #dock')) {
      const r = bar.getBoundingClientRect();
      if (!r.width || !r.height || r.bottom <= frame.top || r.top >= frame.bottom) continue;
      if (bar.id === 'dock') bottom = Math.min(bottom, r.top - 6);
      else top = Math.max(top, r.bottom + 6);
    }
    return { top: top - frame.top, height: Math.max(1, bottom-top), width: Math.max(1, stage.clientWidth-12) };
  }
  hook(u, 'sceneExtra', () => () => {
    const stage = document.getElementById('stage'), seats = u.Cls.lay;
    if (!stage?.clientWidth || !stage.clientHeight || !seats) return 0;
    // Fit the existing scene while the separator follows the pointer. Rebuild the
    // illustrated side walls once at the final width, after release or cancellation.
    if (document.documentElement.hasAttribute('data-cm-resizing-sidebar') && u.Cls.L) return u.Cls.extra;
    const base = u.ART.layout(seats.rows, seats.groups, 0, seats.per, seats.side, u.viewFlip());
    const bounds = roomBounds(stage);
    if (bounds.height < 24) return 0;
    const scale = Math.min(1.2, bounds.height / base.H);
    return Math.min(maxClassroomSideSpace, Math.max(0, Math.round(bounds.width / scale - base.W)));
  });
  hook(u, 'fitView', () => () => {
    const stage = document.getElementById('stage'), inner = document.getElementById('stageInner');
    const layout = u.Cls.L;
    if (!stage?.clientWidth || !stage.clientHeight || !inner || !layout) return;
    if (u.Cls.extra !== u.sceneExtra()) {
      u.Cls.view.fit = true;
      u.drawScene();
      return;
    }
    const {width,height,top} = roomBounds(stage);
    const s = Math.min(1.2, width / layout.W, height / layout.H);
    const x = Math.round((stage.clientWidth - layout.W*s)/2);
    const y = Math.round(top + (height - layout.H*s)/2);
    u.Cls.view = { x, y, s, fit: true };
    inner.style.transform = `translate(${x}px,${y}px) scale(${s})`;
  });
  hook(ui, 'modal', original => options => {
    if (!options.cls?.split(' ').includes('cm-modal')) return original(options);
    const opener = document.activeElement as HTMLElement | null;
    const result = original({ ...options, onClose() {
      options.onClose?.();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    } });
    const dialog = document.querySelector<HTMLElement>('#modalHost .cm-modal');
    if (dialog) {
      dialog.tabIndex = -1;
      dialog.setAttribute('aria-label', String(options.title));
      dialog.focus({ preventScroll: true });
      dialog.addEventListener('keydown', event => {
        if (event.key !== 'Tab') return;
        const controls = Array.from(dialog.querySelectorAll<HTMLElement>('button:enabled,input:enabled,textarea:enabled,select:enabled,a[href],summary'))
          .filter(el => el.getClientRects().length > 0);
        const first = controls[0], last = controls.at(-1), active = document.activeElement;
        if (event.shiftKey && (active === first || active === dialog)) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && active === last) { event.preventDefault(); first?.focus(); }
      });
    }
    return result;
  });
  const heartbeat = setInterval(() => {
    const today = new Date().toDateString();
    if (today !== date) {
      date = today;
      dailyRail.sync();
      if (ui.page === 'class') {
        u.drawScene();
        refreshClassroomRail(u);
      }
      if (document.querySelector('#dutyBody')) u.renderDutyModal(false);
    }
    timers.tick();
  }, 500);

  function controls() {
    ui.hideCard(); ui.closePop();
    const prefs = preferences(u);
    const cls = u.curCls();
    const boardTools = cls && u.Cls.L?.flip ? '<section class="cm-group"><h3>课堂板书</h3><div class="cm-buttons">' +
      button('edit-board', '编辑板书') + button('slide-board', activeBoard().open ? '合上黑板' : '拉开黑板') + '</div></section>' : '';
    const cornerTools = cls ? '<section class="cm-group"><header><h3>教室角落</h3><button type="button" class="btn btn-xs btn-ghost" data-replay-guide>重看课堂提示</button></header><div class="cm-buttons">' +
      button('book-corner', '图书角') + button('english-corner', '英语角') +
      (u.isHr(cls.id) ? button('duty-roster', '值日表') : '') + '</div><p class="cm-hint">点图钉可将常用工具固定到「上课」底栏。</p></section>' : '';
    const pref = (key: keyof typeof prefs, label: string) => '<label class="chk"><input type="checkbox" data-pref="' + key + '"' + (prefs[key] ? ' checked' : '') + '>' + label + '</label>';
    ui.modal({ title: '课堂工具', cls: 'cm-modal cm-controls', wide: true, noFocus: true, foot: '<button type="button" class="btn btn-light" data-act="cm-dismiss-modal">完成</button>',
      body: '<div class="cm-controls-grid"><div class="cm-controls-col">' +
        '<section class="cm-group"><h3>互动工具</h3><div class="cm-buttons">' + button('feedback', '记录课堂表现') + button('birthday', '制作生日贺卡') + (cls ? button('class-board', '班级大屏') : '') + '</div></section>' +
        cornerTools +
        '<section class="cm-group"><h3>课堂偏好</h3><div class="cm-prefs">' + pref('birthdays', '显示生日提醒') + pref('pointByDefault', '记录表现时默认加 1 分') + '</div></section></div>' +
        '<div class="cm-controls-col"><section class="cm-group"><h3>课堂计时</h3>' + timers.fields() + '</section>' + boardTools + '</div></div>',
      mount(host: HTMLElement) {
        const bind = (key: string, fn: () => void | Promise<void>) => { action(host, key).onclick = async () => { try { await fn(); } catch (e) { ui.toast(errorMessage(e)); } }; };
        if (cls) {
          guide.bindControls(host);
          bind('class-board', () => openClassBoard(u, bridge, cls));
          bind('book-corner', () => ui.act['cm-room-book']());
          bind('english-corner', () => ui.act['cm-room-english']());
          if (u.isHr(cls.id)) bind('duty-roster', () => ui.act['duty-open']());
        }
        if (boardTools) {
          bind('edit-board', () => ui.act['cm-board-edit']());
          bind('slide-board', () => {
            ui.act['cm-board-toggle']();
            action(host, 'slide-board').textContent = activeBoard().open ? '合上黑板' : '拉开黑板';
          });
        }
        timers.sync();
        bind('feedback', () => feedbackDialog(u));
        bind('birthday', () => birthdayDialog(u, bridge));
        for (const input of host.querySelectorAll<HTMLInputElement>('[data-pref]')) input.onchange = () => {
          u.S.settings.classroom = { ...u.S.settings.classroom, [input.dataset.pref!]: input.checked };
          u.save(); refreshPrivate(u);
        };
      },
    });
  }
  const guarded = (fn: () => void) => { try { fn(); } catch (e) { ui.toast(errorMessage(e)); } };
  addAction('cm-classroom', controls);
  addAction('cm-praise', el => guarded(() => feedbackDialog(u, el.dataset.sid)));
  hook(ui.act, 'pt-quick', () => (el: HTMLElement) => guarded(() => feedbackDialog(u, el.dataset.sid)));
  hook(ui.act, 'pick-good', () => (el: HTMLElement) => { ui.act['pick-close'](); guarded(() => feedbackDialog(u, el.dataset.sid, '回答问题')); });
  hook(ui.act, 'ai-tpl', old => (el: HTMLElement, ...args: any[]) => {
    if (el.dataset.tpl === 'birthday') guarded(() => birthdayDialog(u, bridge, el.dataset.sid));
    else old(el, ...args);
  });
  if (saveObservation) addAction('cm-edit-observation', el => editObservation(u, el.dataset.id || '', el.dataset.sid || '', saveObservation));
  hook(ui.act, 'rec-del', old => (el: HTMLElement) => {
    if (!undoPraise(u, el.dataset.id ?? '')) return old(el);
    u.openStudent(el.dataset.sid, 'records');
  });
  hook(ui.act, 'pt-del', old => (el: HTMLElement) => {
    // A teacher can also revoke only the point from the existing points tab.
    const record = (u.S.records as Praise[]).find(r => r.source === 'classmemo-praise' && r.pointId === el.dataset.id);
    if (record) delete record.pointId;
    return old(el);
  });
  hook(ui, 'showCard', old => (...args) => {
    old(...args); const b = document.querySelector('#hcard [data-act="pt-quick"]'); if (b) b.textContent = '记录表现';
  });
  hook(u, 'openStudent', old => (sid: string, ...args) => {
    old(sid, ...args);
    const actions = document.querySelector('#drawerHost .dr-tools');
    if (actions && !actions.querySelector('[data-act="cm-praise"]')) {
      const b = document.createElement('button'); b.className = 'btn btn-sm btn-light'; b.dataset.act = 'cm-praise'; b.dataset.sid = sid; b.textContent = '记录表现'; actions.prepend(b);
    }
    const editButton = (id: string, praise: boolean) => saveObservation
      ? '<button type="button" class="btn btn-sm btn-ghost" data-act="cm-edit-observation" data-id="' + esc(id) +
        '" data-sid="' + esc(sid) + '">' + (praise ? '编辑补充观察' : '编辑观察') + '</button>' : '';
    if (u.Stu?.tab === 'records') {
      const records = new Map((u.S.records as Praise[]).filter(r => r.source === 'classmemo-praise' && r.sid === sid).map(r => [r.id, r]));
      for (const link of document.querySelectorAll<HTMLElement>('#drBody [data-act="rec-del"]')) {
        const id = link.dataset.id || '', record = records.get(id);
        link.insertAdjacentHTML('beforebegin', editButton(id, !!record));
        if (record) link.insertAdjacentHTML('beforebegin', shareObservationButton(record));
      }
    }
    if (u.Stu?.tab === 'points') {
      // The vendor drawer identifies its class with clsOfStu, including multiple memberships.
      const rows = history(u, sid, u.clsOfStu(sid)?.id);
      if (rows.length) document.querySelector('#drBody')?.insertAdjacentHTML('afterbegin', '<section class="panel cm-profile-history"><h3>最近的表现记录</h3>' +
        rows.map(r => '<div class="cm-history-row">' + historyRow(r) + editButton(r.id, true) + shareObservationButton(r) + '</div>').join('') + '</section>');
    }
  });
  const dailyRail = classroomDailyRail(u, () => { if (ui.page === 'class') ui.pages.class.resize?.(); });
  restore.push(dailyRail.dispose);
  hook(ui.act, 'toggle-rail', () => dailyRail.toggle);
  restore.push(installClassSwitcher(u));
  hook(ui.pages.class, 'render', old => (...args) => {
    old(...args);
    dailyRail.mount();
    document.querySelector('.class-page .top-tools')?.insertAdjacentHTML('beforeend', '<button class="btn btn-light cm-classroom-entry" data-act="cm-classroom">' + toolsIcon + '<span>课堂工具</span></button>');
    timers.sync();
  });
  // Resolve membership within this class, including students who also belong to another class.
  hook(u, 'dutyDay', () => (cid: string, weekday: number) => {
    if (weekday < 1 || weekday > u.S.settings.days) return [];
    const roster = new Map<string, Upstream>((u.clsById(cid)?.students ?? []).map((student: Upstream) => [student.id, student]));
    const ids = (u.S.duty?.[cid] ?? {})[weekday];
    return Array.isArray(ids) ? [...new Set<string>(ids)].flatMap(id => roster.has(id) ? [roster.get(id)!] : []) : [];
  });
  hook(u, 'dutyHas', () => (cid: string) =>
    Object.keys(u.S.duty?.[cid] ?? {}).some(day => u.dutyDay(cid, Number(day)).length > 0));
  hook(u, 'renderDutyModal', original => (opening?: boolean) => {
    original(opening);
    if (!opening && ui.page === 'class') { u.drawScene(); u.Cls.renderRail(); }
  });
  const openDuty = (event: KeyboardEvent) => {
    if ((event.key === 'Enter' || event.key === ' ') && (event.target as Element)?.closest?.('#stage .duty-board')) {
      event.preventDefault(); ui.act['duty-open']();
    }
  };
  document.addEventListener('keydown', openDuty);
  restore.push(() => document.removeEventListener('keydown', openDuty));
  // When the overview is folded, provide the same names beside the teaching
  // controls. At a grazing angle a wall sign alone is too narrow to read.
  function syncDutyCaption() {
    const dock = document.getElementById('dock');
    if (!dock) return;
    const cls = u.curCls();
    const names = cls && u.isHr(cls.id) ? u.dutyOn(cls.id, u.todayStr()).map((s: Upstream) => s.name).join('、') : '';
    let label = dock.querySelector<HTMLButtonElement>('.cm-duty-caption');
    if (!names) { label?.remove(); return; }
    if (!label) {
      label = document.createElement('button');
      label.className = 'cm-duty-caption';
      label.type = 'button';
      label.dataset.act = 'duty-open';
      dock.prepend(label);
    }
    const caption = '今日值日 · ' + names;
    if (label.title !== caption) { label.textContent = caption; label.title = caption; }
  }
  hook(u, 'renderDock', old => (...args) => {
    old(...args);
    const select = document.querySelector<HTMLSelectElement>('#dock select.sel');
    if (select && 'HTMLSelectedContentElement' in window) {
      // The native selectedcontent follows option changes while giving the title
      // its own clipping box, separate from the arrow on a narrow toolbar.
      select.insertAdjacentHTML('afterbegin', '<button type="button"><selectedcontent></selectedcontent></button>');
    }
    syncDutyCaption();
    guide.syncDock();
    if (u.Cls.view?.fit) u.fitView();
  });
  hook(u, 'drawScene', old => (...args) => { guide.hide(); syncDutyCaption(); old(...args); });
  hook(u, 'subjectCommentContext', old => (s, chosenClass) => {
    const cls = chosenClass ?? studentClass(u, s.id);
    return old(s, cls) + (cls ? subjectPraiseContext(u.S.records, s.id, cls.id) : '');
  });
  hook(u, 'hrRailBirth', old => (...args) => preferences(u).birthdays ? old(...args) : '');
  hook(u, 'boardData', original => cls => {
    const board = original(cls);
    if (cls && !u.isHr(cls.id)) {
      board.leftAct = 'cm-board-progress';
      board.rightAct = 'cm-board-homework';
    }
    return board;
  });
  for (const [handlers, key] of [[ui.act,'todo-add'],[ui.act,'todo-del'],[ui.chg,'todo-done']] as const) {
    hook(handlers, key, original => (...args) => {
      original(...args);
      if (ui.page === 'class') u.drawScene();
    });
  }
  hook(u, 'hrBoardData', old => (...args) => {
    const board = old(...args);
    const todos = (u.S.todos ?? []).filter((t: Upstream) => !t.done && (!t.cid || t.cid === args[0].id));
    board.reminders = board.rightLines.slice(1); // The duty roster is already on the cleaning rack.
    board.rightTitle = '待办';
    board.rightLines = todos.length ? todos.map((t: Upstream) => t.text) : ['暂无待办'];
    board.rightAct = 'cm-todos';
    if (!preferences(u).birthdays) { board.bdays = []; board.hideRightBoard = true; }
    return board;
  });
  hook(ui, 'shell', old => (...args) => { old(...args); dailyRail.mount(); });
  hook(ui, 'go', old => (...args) => {
    if (document.querySelector('#modalHost .cm-modal')) ui.closeModal();
    const result = old(...args);
    dailyRail.mount();
    return result;
  });
  return () => {
    if (document.querySelector('#modalHost .cm-modal')) ui.closeModal();
    clearInterval(heartbeat); restore.reverse().forEach(fn => fn());
  };
}
