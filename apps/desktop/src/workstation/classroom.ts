import { openClassBoard } from './class-board';
import { installLessonTimer } from './class-timer';
import { classroomGuide } from './classroom-guide';
import { installClassSwitcher } from './class-switcher';
import { registerSlideProjector } from './slide-projector';
import { classroomHonors } from './ink-honors';
import { classroomDailyRail, refreshClassroomRail } from './daily-rail';
import { inkLayout, inkScene } from './ink-room';
import { installInkClassActions, readInkBoard } from './ink-class-actions';
import { maxClassroomSideSpace, samePresentationContent, sanitizeClassroomSnapshot, type ClassroomSnapshot, type DesktopBridge } from '@classmemo/shared';
import { errorMessage } from '../api';
import type { Upstream } from './runtime';
import { action, birthdayDialog, button, feedbackDialog, history, historyRow, refreshPrivate, shareObservationButton, editObservation, type SaveObservationText } from './classroom-dialogs';
import { classroomView, escapeMarkup as esc, preferences, roomSnapshot, studentClass, subjectPraiseContext, undoPraise, type Praise } from './classroom-model';

const labels = { 'read-aloud': '英语领读', slide: '教学课件', classroom: '班级座位', birthday: '生日祝福', praise: '课堂表扬', timer: '课堂计时', blank: '空白屏' };
const toolsIcon = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M4 8h9m4 0h3M4 16h3m4 0h9"/><circle cx="15" cy="8" r="2"/><circle cx="9" cy="16" r="2"/></svg>';
const displayIcon = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 17v4m-4 0h8"/></svg>';

export function installClassroom(u: Upstream, bridge: DesktopBridge, saveObservation?: SaveObservationText): () => void {
  const ui = u.UI, restore: (() => void)[] = [];
  let protectMirroredDesktop = false;
  let curtain: HTMLDialogElement | undefined;
  function shieldTeacher() {
    if (curtain?.isConnected) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'cm-teacher-curtain';
    dialog.setAttribute('aria-labelledby', 'cm-curtain-title');
    dialog.innerHTML = '<h2 id="cm-curtain-title" tabindex="-1">教师工作台已遮住</h2><p>先停止整屏镜像或切换教室信号源，再返回查看私人记录。</p><button class="btn btn-dark">已停止镜像，返回工作台</button><small role="status"></small>';
    dialog.addEventListener('cancel', event => event.preventDefault());
    dialog.querySelector('button')!.onclick = async () => {
      ++revision;
      try {
        await bridge.closeClassroom?.();
        await bridge.setClassroomShield?.(false);
        dialog.remove(); curtain = undefined;
      } catch { dialog.querySelector('small')!.textContent = '未能返回工作台，请确认已停止镜像后重试。'; }
    };
    document.body.append(dialog);
    dialog.showModal(); curtain = dialog;
    dialog.querySelector('h2')!.focus();
  }
  void bridge.classroomDisplays?.().then(info => {
    if (info.shielded) { protectMirroredDesktop = true; shieldTeacher(); }
  }).catch(() => {});
  restore.push(() => curtain?.remove());
  const timers = installLessonTimer(u, syncProjectedTimer, () => {
    const current = timers.current();
    if (current) void publish({ kind: 'timer', title: current.label || '课堂计时', view: classroomView(u),
      className: u.curCls()?.name ?? '', timer: current.clock }).catch(e => ui.toast(errorMessage(e)));
  });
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
  let open = false, revision = 0, publicClassId: string | undefined;
  let dutyClassId: string | undefined, date = new Date().toDateString();
  function currentRoom(title?: string) {
    const room = roomSnapshot(u, title, !!dutyClassId && u.curCls()?.id === dutyClassId);
    const timer = timers.timer();
    if (timer) {
      room.timer = { ...timer };
      // While the clock occupies the smartboard, keep its underlying lesson text private.
      room.chalkboard = { ...activeBoard(), screen: '' };
    }
    return room;
  }
  let pendingOpen: symbol | undefined;
  let selected: ClassroomSnapshot | undefined, publishedTimer: ReturnType<typeof timers.current>;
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
  function status() {
    const label = open ? '学生窗口已打开 · ' + (selected ? labels[selected.kind] : '课堂展示') : '展示窗口已关闭';
    const tool = document.querySelector<HTMLButtonElement>('[data-act="cm-classroom"]');
    if (tool) { tool.dataset.open = String(open); tool.title = '课堂工具 · ' + label; tool.setAttribute('aria-label', tool.title); }
    const stop = document.querySelector<HTMLButtonElement>('#app .top-tools [data-act="cm-stop-display"]');
    if (stop) { stop.hidden = !open; stop.title = label; }
    const foot = document.querySelector('#app .side-foot');
    let indicator = foot?.querySelector<HTMLButtonElement>('.cm-live');
    if (open && foot) {
      if (!indicator) {
        indicator = document.createElement('button');
        indicator.className = 'cm-live';
        indicator.dataset.act = 'cm-live';
        indicator.innerHTML = displayIcon + '<span></span>';
        foot.prepend(indicator);
      }
      if (indicator.title !== label) {
        indicator.title = label;
        indicator.setAttribute('aria-label', label);
        indicator.querySelector('span')!.textContent = label;
      }
    } else indicator?.remove();
    const panel = document.querySelector('.cm-controls');
    if (panel) {
      const out = panel.querySelector<HTMLElement>('[data-status]')!;
      if (out.textContent !== label) out.textContent = label;
      out.dataset.open = String(open);
      action(panel, 'blank').disabled = !open; action(panel, 'close').disabled = !open;
    }
  }
  const unsubscribe = bridge.subscribeClassroom?.(value => {
    open = value;
    if (!open) { dutyClassId = undefined; revision++; pendingOpen = undefined; selected = undefined; publishedTimer = undefined; }
    status();
  });
  async function publish(input: ClassroomSnapshot, mode?: 'fullscreen' | 'windowed') {
    const previous = selected, previousTimer = publishedTimer, previousClassId = publicClassId;
    const ticket = ++revision, attempt = Symbol();
    const opening = !open && !pendingOpen;
    if (!open) pendingOpen = attempt;
    try {
      if (protectMirroredDesktop) {
        shieldTeacher();
        if (!bridge.setClassroomShield) throw Error('当前版本无法开启镜像保护。');
        await bridge.setClassroomShield(true);
        if (revision !== ticket) return;
        mode = 'fullscreen';
      }
      if (!bridge.presentClassroom) throw Error('当前环境无法打开课堂展示。');
      const snapshot = sanitizeClassroomSnapshot(input);
      if (snapshot.kind === 'classroom' || snapshot.kind === 'read-aloud') publicClassId = u.curCls()?.id;
      selected = snapshot;
      publishedTimer = snapshot.kind === 'timer' ? timers.current() : undefined;
      await bridge.presentClassroom(snapshot, mode);
      if (opening && revision === ticket) ui.toast('学生窗口已打开，请查看教室屏幕。');
    } catch (error) {
      if (revision === ticket) {
        selected = previous;
        publishedTimer = previousTimer;
        publicClassId = previousClassId;
      }
      if (curtain?.isConnected) {
        const message = '学生展示未能打开。教师工作台仍已遮住。';
        curtain.querySelector('[role="status"]')!.textContent = message;
        throw Error(message);
      }
      throw error;
    } finally {
      if (pendingOpen === attempt) pendingOpen = undefined;
      status();
    }
  }
  restore.push(registerSlideProjector(publish));
  function update(snapshot: ClassroomSnapshot) {
    if ((!open && !pendingOpen) || !bridge.updateClassroom) return;
    // The teacher's available stage width can change while teaching. Keep the
    // projected room's margins until its class, seating layout or viewpoint changes.
    if (snapshot.scenery && selected?.scenery && publicClassId === u.curCls()?.id &&
        snapshot.view === selected.view && JSON.stringify(snapshot.seating) === JSON.stringify(selected.seating)) {
      snapshot.scenery.sideSpace = selected.scenery.sideSpace;
    }
    if (selected && snapshot.secondsRemaining === selected.secondsRemaining && samePresentationContent(snapshot, selected)) return;
    const previous = selected, ticket = ++revision;
    selected = snapshot;
    status();
    void bridge.updateClassroom(snapshot).then(stillOpen => {
      if (!stillOpen && revision === ticket) { open = false; pendingOpen = undefined; selected = undefined; publishedTimer = undefined; status(); }
    }).catch(e => {
      if (revision === ticket) { selected = previous; status(); ui.toast(errorMessage(e)); }
    });
  }
  function blank() {
    update({ kind: 'blank', className: '', title: '', view: classroomView(u) });
  }
  function syncProjectedTimer() {
    if (!(open || pendingOpen) || selected?.kind !== 'timer' || !publishedTimer) return;
    if (!timers.has(publishedTimer)) { blank(); return; }
    update({ ...selected, timer: { ...publishedTimer.clock } });
  }
  const heartbeat = setInterval(() => {
    const today = new Date().toDateString();
    if (today !== date) {
      date = today;
      dailyRail.sync();
      if (ui.page === 'class') {
        u.drawScene();
        refreshClassroomRail(u);
      }
      else if (open && selected?.kind === 'classroom' && selected.duty && publicClassId === u.curCls()?.id) update(currentRoom(selected.title));
      if (document.querySelector('#dutyBody')) u.renderDutyModal(false);
    }
    timers.tick();
    if (document.querySelector('.cm-controls')) status();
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
    const dutyOption = cls && u.isHr(cls.id) ? '<label class="chk"><input type="checkbox" data-share-duty' +
      (dutyClassId === cls.id ? ' checked' : '') + '>本次投屏公开本班今日值日名单</label>' : '';
    const pref = (key: keyof typeof prefs, label: string) => '<label class="chk"><input type="checkbox" data-pref="' + key + '"' + (prefs[key] ? ' checked' : '') + '>' + label + '</label>';
    ui.modal({ title: '课堂工具', cls: 'cm-modal cm-controls', wide: true, noFocus: true, foot: '<button type="button" class="btn btn-light" data-act="cm-dismiss-modal">完成</button>',
      body: '<div class="cm-controls-grid"><div class="cm-controls-col"><section class="cm-group"><header><h3>学生屏</h3><span data-status></span></header><input class="inp" name="topic" aria-label="公开课题" maxlength="120" placeholder="公开课题（可选）" value="' + esc(selected?.kind === 'classroom' && selected.title !== '我们的教室' ? selected.title : '') + '">' + dutyOption + '<div class="cm-buttons">' +
        button('fullscreen-room', '全屏展示座位表') + button('room', '窗口展示座位表') + button('blank', '清空展示') + button('close', '关闭展示') + '</div><p class="cm-hint" data-screen-route></p><details class="cm-display-guide"><summary>教室设备怎么连接？</summary>' +
        '<p>自带电脑：接 HDMI 或无线扩展显示器后，教学内容可单独展示。使用投屏软件时只共享学生窗口。</p>' +
        '<p>整屏镜像：先勾选下方选项，再打开学生展示。看到学生画面后，才开启系统镜像。勾选本身不会遮挡工作台。系统通知和其他软件仍可能出现在大屏上。</p>' +
        '<label class="chk"><input type="checkbox" data-mirror-protect' + (protectMirroredDesktop ? ' checked' : '') + '>镜像授课时遮住教师工作台</label>' +
        '<p>镜像时要连续翻页，可提前导出学生版课件，直接在浏览器或课件软件中翻页。</p>' +
        '<p>使用教室电脑：通过学校允许的渠道传递学生版课件或离线领读文件，如获准使用的 U 盘或校内文件平台。在教室直接打开即可。</p></details></section>' +
        boardTools + cornerTools + '</div><div class="cm-controls-col"><section class="cm-group"><h3>课堂计时</h3>' + timers.fields() + '</section>' +
        '<section class="cm-group"><h3>互动工具</h3><div class="cm-buttons">' + button('feedback', '记录课堂表现') + button('birthday', '制作生日贺卡') + (cls ? button('class-board', '班级大屏') : '') + '</div></section>' +
        '<section class="cm-group"><h3>课堂偏好</h3><div class="cm-prefs">' + pref('birthdays', '显示生日提醒') + pref('pointByDefault', '记录表现时默认加 1 分') + pref('motion', '展示贺卡时使用轻动效') + '</div></section></div></div>',
      mount(host: HTMLElement) {
        const bind = (key: string, fn: () => void | Promise<void>) => { action(host, key).onclick = async () => { try { await fn(); } catch (e) { ui.toast(errorMessage(e)); } }; };
        const route = host.querySelector<HTMLElement>('[data-screen-route]')!;
        void bridge.classroomDisplays?.().then(info => {
          route.textContent = info.extended ? '检测到扩展屏，可将教学内容单独展示。' : '当前只有一个独立桌面。整个桌面镜像时，切回教师工作台也会出现在大屏上。';
        }).catch(() => { route.textContent = '可在系统显示设置中查看是否已连接扩展屏。'; });
        const protect = host.querySelector<HTMLInputElement>('[data-mirror-protect]')!;
        protect.onchange = () => { protectMirroredDesktop = protect.checked; };
        const share = host.querySelector<HTMLInputElement>('[data-share-duty]');
        if (share) share.onchange = () => {
          dutyClassId = share.checked && cls?.id === u.curCls()?.id ? cls.id : undefined;
          if ((open || pendingOpen) && selected?.kind === 'classroom' && publicClassId === cls.id) update(currentRoom(selected.title));
        };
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
        const seatPlan = () => currentRoom(host.querySelector<HTMLInputElement>('[name="topic"]')!.value.trim() || '我们的教室');
        bind('room', () => publish(seatPlan(), 'windowed'));
        bind('fullscreen-room', async () => { await publish(seatPlan(), 'fullscreen'); if (host.isConnected) ui.closeModal(); });
        bind('blank', blank);
        bind('close', async () => { await bridge.closeClassroom?.(); });
        timers.sync();
        bind('feedback', () => feedbackDialog(u, publish));
        bind('birthday', () => birthdayDialog(u, bridge, publish));
        for (const input of host.querySelectorAll<HTMLInputElement>('[data-pref]')) input.onchange = () => {
          u.S.settings.classroom = { ...u.S.settings.classroom, [input.dataset.pref!]: input.checked };
          u.save(); refreshPrivate(u);
        };
        status();
      },
    });
  }
  const guarded = (fn: () => void) => { try { fn(); } catch (e) { ui.toast(errorMessage(e)); } };
  addAction('cm-stop-display', () => { void bridge.closeClassroom?.().catch(e => ui.toast(errorMessage(e))); });
  addAction('cm-classroom', controls); addAction('cm-live', controls);
  addAction('cm-fullscreen-room', () => guarded(() => {
    const title = selected?.kind === 'classroom' && publicClassId === u.curCls()?.id ? selected.title : undefined;
    void publish(currentRoom(title), 'fullscreen').catch(e => ui.toast(errorMessage(e)));
  }));
  addAction('cm-praise', el => guarded(() => feedbackDialog(u, publish, el.dataset.sid)));
  hook(ui.act, 'pt-quick', () => (el: HTMLElement) => guarded(() => feedbackDialog(u, publish, el.dataset.sid)));
  hook(ui.act, 'pick-good', () => (el: HTMLElement) => { ui.act['pick-close'](); guarded(() => feedbackDialog(u, publish, el.dataset.sid, '回答问题')); });
  hook(ui.act, 'ai-tpl', old => (el: HTMLElement, ...args: any[]) => {
    if (el.dataset.tpl === 'birthday') guarded(() => birthdayDialog(u, bridge, publish, el.dataset.sid));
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
    document.querySelector('.class-page .top-tools')?.insertAdjacentHTML('beforeend', '<button class="btn btn-light cm-classroom-entry" data-act="cm-classroom">' + toolsIcon + '<span>课堂工具</span></button><button class="btn btn-light cm-stop-display" data-act="cm-stop-display" hidden>' + displayIcon + '<span>结束展示</span></button>');
    status(); timers.sync();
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
    if (u.Cls.mode === 'seat') document.querySelector('#dock .subbar')?.insertAdjacentHTML('beforeend',
      '<button class="btn btn-sm btn-light" data-act="cm-fullscreen-room">' + displayIcon + ' 展示座位表</button>');
    syncDutyCaption();
    guide.syncDock();
    if (u.Cls.view?.fit) u.fitView();
  });
  function refreshDisplayedRoom() {
    if (dutyClassId && (dutyClassId !== u.curCls()?.id || !u.isHr(dutyClassId))) dutyClassId = undefined;
    if ((open || pendingOpen) && selected?.kind === 'read-aloud' && publicClassId !== u.curCls()?.id) { blank(); return; }
    // Native update also replaces a pending viewer's first snapshot before it is shown.
    if ((open || pendingOpen) && selected?.kind === 'classroom' && ui.page === 'class') {
      try {
        const cid = u.curCls()?.id;
        update(currentRoom(cid === publicClassId ? selected.title : undefined)); publicClassId = cid;
      } catch (e) {
        blank(); ui.toast('无法展示当前班级：' + errorMessage(e), 6000);
      }
    }
  }
  hook(u, 'drawScene', old => (...args) => { guide.hide(); syncDutyCaption(); old(...args); refreshDisplayedRoom(); });
  window.addEventListener('cm-board-change', refreshDisplayedRoom);
  restore.push(() => window.removeEventListener('cm-board-change', refreshDisplayedRoom));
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
  hook(ui, 'shell', old => (...args) => { old(...args); dailyRail.mount(); status(); });
  hook(ui, 'go', old => (...args) => {
    if (document.querySelector('#modalHost .cm-modal')) ui.closeModal();
    const result = old(...args);
    dailyRail.mount();
    return result;
  });
  return () => {
    if (document.querySelector('#modalHost .cm-modal')) ui.closeModal();
    clearInterval(heartbeat); unsubscribe?.(); restore.reverse().forEach(fn => fn());
    document.querySelector('.cm-live')?.remove();
  };
}
