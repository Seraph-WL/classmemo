import type { RosterStudent } from '@classmemo/shared';
import { escapeMarkup as esc } from './classroom-model';
import { sortedRoster } from './homework-roster';
import { refreshClassroomRail } from './daily-rail';
import type { Upstream } from './runtime';
import './attendance.css';

const labels = { late: '迟到', absent: '缺勤', leave: '请假', present: '出勤' };
type Mark = keyof typeof labels;
type Status = Mark | undefined;
type Change = { id: string; before: Status; after: Status };
type Edit = { classId: string; date: string; changes: Change[] };
const marks = Object.keys(labels) as Mark[];

function attendanceSummary(students: RosterStudent[], records: Record<string, Mark>) {
  const sum = { late: 0, absent: 0, leave: 0, present: 0, pending: 0, total: students.length, arrived: 0 };
  for (const student of students) {
    const status = records[student.id];
    if (Object.hasOwn(labels, status)) sum[status]++;
    else sum.pending++;
  }
  sum.arrived = sum.present + sum.late;
  return sum;
}
type Summary = ReturnType<typeof attendanceSummary>;
function tally(sum: Summary) {
  if (!sum.total) return '暂无学生';
  if (sum.pending === sum.total) return '待点名 ' + sum.total + ' 人';
  return '实到 ' + sum.arrived + ' / ' + sum.total + (sum.pending ? ' · 待点名 ' + sum.pending : '');
}
function finishLabel(sum: Summary) {
  return sum.pending === sum.total ? '全班出勤' : '其余 ' + sum.pending + ' 人出勤';
}

export function installAttendance(u: Upstream) {
  const originalDock = u.attDockHTML, originalClick = u.onSeatClick, originalMode = u.UI.act['cls-mode'];
  if (!originalDock || !originalClick) return () => {};
  const originalRail = u.hrRailAtt, originalDay = u.attOf, originalSum = u.attSum, originalClear = u.UI.act['att-clear'];
  let brush: Mark = 'late';
  let undo: Edit | undefined;
  const day = () => u.Cls.attDate || u.todayStr();
  const active = () => {
    const cls = u.curCls();
    return u.UI.page === 'class' && u.Cls.mode === 'att' && cls && u.isHr(cls.id) ? cls : undefined;
  };
  u.attOf = (date: string, cid = u.S.settings.hr) => {
    const base = originalDay(date), scoped = u.S.attendanceByClass?.[date]?.[cid];
    return scoped ? {...base, ...scoped} : base;
  };
  u.attSum = (cls: Upstream, date: string) => {
    const summary = attendanceSummary(cls?.students ?? [], u.attOf(date, cls?.id));
    return {...summary, present: summary.arrived}; // Original callers use present for the arrival total.
  };
  const statusOf = (id: string): Status => u.attOf(day())[id];
  const sameDay = (edit: Edit) => active()?.id === edit.classId && day() === edit.date;
  const canUndo = () => undo && sameDay(undo);
  function write(changes: Change[], cid: string) {
    const date = day(), records = u.S.attendance[date] ??= {};
    const otherMembers = new Set<string>();
    for (const other of u.S.classes) {
      if (other.id !== cid) for (const student of other.students) otherMembers.add(student.id);
    }
    for (const { id, after } of changes) {
      let target = records;
      if (otherMembers.has(id) || u.S.attendanceByClass?.[date]?.[cid]?.[id]) {
        const scoped = u.S.attendanceByClass ??= {}, sheets = scoped[date] ??= {};
        target = sheets[cid] ??= {};
        delete records[id];
      }
      if (after === undefined) delete target[id];
      else target[id] = after;
    }
    u.save(true);
    u.renderDock();
    u.drawScene();
    refreshClassroomRail(u);
  }
  function apply(changes: Change[]) {
    const cls = active();
    if (!cls || !changes.length) return;
    undo = {classId: cls.id, date: day(), changes};
    write(changes, cls.id);
  }
  function mark(id: string, after: Mark) {
    const cls = active(), before = statusOf(id);
    if (!cls?.students.some((s: RosterStudent) => s.id === id) || before === after) return;
    apply([{id, before, after}]);
  }
  function finish() {
    const cls = active();
    if (!cls) return;
    const records = u.attOf(day());
    const changes = cls.students.filter((s: RosterStudent) => !records[s.id])
      .map((s: RosterStudent) => ({id: s.id, before: undefined, after: 'present' as const}));
    apply(changes);
    if (changes.length) u.UI.toast('已登记 ' + changes.length + ' 人出勤');
  }
  function revert() {
    if (!undo || !sameDay(undo)) return;
    const {classId} = undo, ids = new Set(active().students.map((s: RosterStudent) => s.id));
    const current = u.attOf(day());
    const changes = undo.changes.filter(c => ids.has(c.id) && current[c.id] === c.after)
      .map(c => ({id:c.id,before:c.after,after:c.before}));
    undo = undefined;
    if (changes.length) write(changes, classId);
    else u.renderDock();
    u.UI.toast(changes.length ? '已撤销上次考勤登记' : '记录已变更，已保留最新状态');
  }
  function buttons(selected: Status, counts?: Record<Mark, number>) {
    return marks.map(key => {
      const action = counts ? ' data-act="cm-att-brush"' : '';
      const count = counts && key !== 'present' && counts[key] ? '<small> '+counts[key]+'</small>' : '';
      return '<button type="button" data-mark="'+key+'"'+action+' aria-label="'+labels[key]+
        '" aria-pressed="'+(key === selected)+'">'+labels[key]+count+'</button>';
    }).join('');
  }
  const undoButton = () => '<button class="btn btn-sm btn-ghost" data-act="cm-att-undo"'+(canUndo() ? '' : ' disabled')+'>撤销</button>';
  u.attDockHTML = (cls: Upstream) => {
    const sum = attendanceSummary(cls.students, u.attOf(day()));
    return '<div class="subbar cm-att-dock"><input type="date" required class="inp" data-chg="att-date" aria-label="考勤日期" value="'+esc(day())+'">'+
      '<span>'+tally(sum)+'</span><div class="cm-att-brush"><span>点座位记</span>'+
      '<div class="cm-att-marks" role="group" aria-label="点座位登记的状态">'+buttons(brush,sum)+'</div></div>'+
      (sum.pending ? '<button class="btn btn-light btn-sm" data-act="cm-att-finish">'+finishLabel(sum)+'</button>' : '')+
      '<button class="btn btn-light btn-sm" data-act="cm-att-roster">按名单登记</button>'+undoButton()+'</div>';
  };
  u.hrRailAtt = (cls: Upstream) => {
    const records = u.attOf(u.todayStr(), cls.id), sum = attendanceSummary(cls.students, records);
    const colors = { present:'--ink', late:'--blue', absent:'--red', leave:'--amber', pending:'--fill' };
    const segments = (Object.keys(colors) as (keyof typeof colors)[]).filter(k => sum[k])
      .map(k => '<i style="background:var('+colors[k]+');flex:'+sum[k]+'"></i>').join('');
    const off = cls.students.filter((s: RosterStudent) => records[s.id] && records[s.id] !== 'present');
    const waiting = sum.pending === sum.total;
    return '<section class="rail-sec cm-att-rail"><div class="rail-k">'+esc(cls.name)+' · 今日出勤<button data-act="cls-mode" data-mode="att">去点名</button></div>'+
      (waiting ? '<div class="muted">'+tally(sum)+'</div>' :
        '<div class="rail-big">'+sum.arrived+'<small>/ '+sum.total+' 人实到</small></div><div class="attbar">'+segments+'</div>'+
        '<div class="muted cm-att-detail">'+(sum.pending ? '待点名 '+sum.pending+' · ' : '')+'请假 '+sum.leave+' · 缺勤 '+sum.absent+' · 迟到 '+sum.late+'</div>')+
      (off.length ? '<div class="mini-list">'+off.slice(0,4).map((s: RosterStudent) => '<button class="mini-item" data-act="open-stu" data-sid="'+esc(s.id)+'">'+u.stuAva(s,24)+'<span class="grow">'+u.stuNmH(s)+'</span><span class="tag '+u.ATT[records[s.id]].tone+'">'+labels[records[s.id] as Mark]+'</span></button>').join('')+'</div>' : '')+'</section>';
  };
  u.UI.act['cls-mode'] = (el: HTMLElement) => {
    if (el.dataset.mode === 'att' && el.closest('#rail')) u.Cls.attDate = u.todayStr();
    return originalMode(el);
  };
  u.onSeatClick = (seat: SVGElement, event: Event) => {
    if (!active()) return originalClick(seat,event);
    clearTimeout(u.Cls.cardT);
    u.UI.hideCard();
    const id = seat.getAttribute('data-sid');
    if (id) mark(id,brush);
  };
  function roster() {
    const cls = active();
    if (!cls) return;
    const scope = {classId:cls.id,date:day(),changes:[]};
    u.UI.modal({ title:'按名单登记考勤', cls:'cm-modal cm-att-dialog', foot:false,
      body:'<div class="cm-att-meta"><strong>'+esc(cls.name)+'</strong><time>'+esc(scope.date)+'</time><span data-tally></span></div>'+
        '<input type="search" class="inp" aria-label="搜索考勤名单" placeholder="姓名、学号或拼音首字母">'+
        '<div class="cm-att-list" aria-label="考勤名单"></div><div class="cm-att-foot"><button class="btn btn-sm btn-light" data-act="att-export">导出本月</button>'+
        undoButton()+'<button class="btn btn-sm btn-dark" data-finish>全班出勤</button><button type="button" class="btn btn-sm btn-light" data-act="cm-dismiss-modal">完成</button></div>',
      mount(host: HTMLElement) {
        const search = host.querySelector<HTMLInputElement>('input[type=search]')!;
        const list = host.querySelector<HTMLElement>('.cm-att-list')!;
        function refreshCount() {
          const sum = attendanceSummary(active().students, u.attOf(day()));
          host.querySelector('[data-tally]')!.textContent = tally(sum);
          const button = host.querySelector<HTMLButtonElement>('[data-finish]')!;
          button.hidden = !sum.pending;
          if (sum.pending) button.textContent = finishLabel(sum);
          host.querySelector<HTMLButtonElement>('[data-act="cm-att-undo"]')!.disabled = !canUndo();
        }
        function show() {
          if (!sameDay(scope)) { u.UI.closeModal(); return; }
          refreshCount();
          const records = u.attOf(day()), rows = sortedRoster(active().students,search.value,'no');
          list.innerHTML = rows.map(s => '<div class="cm-att-row" data-student="'+esc(s.id)+'"><div><b>'+esc(s.name)+'</b><small>'+
            esc(String(s.no || ''))+'<span data-pending'+(records[s.id] ? ' hidden' : '')+'> 待点名</span></small></div><div class="cm-att-marks" role="group" aria-label="'+esc(s.name)+'的考勤">'+
            buttons(records[s.id])+'</div></div>').join('') || '<p class="muted">'+(search.value ? '没有找到这位学生' : '班级还没有学生')+'</p>';
        }
        show();
        search.oninput = show;
        list.onclick = e => {
          if (!sameDay(scope)) { u.UI.closeModal(); return; }
          const b = (e.target as Element).closest<HTMLButtonElement>('button[data-mark]');
          const row = b?.closest<HTMLElement>('[data-student]');
          if (!b || !row) return;
          const id = row.dataset.student!;
          mark(id,b.dataset.mark as Mark);
          const saved = statusOf(id);
          row.querySelector<HTMLElement>('[data-pending]')!.hidden = !!saved;
          for (const el of row.querySelectorAll<HTMLButtonElement>('button')) el.setAttribute('aria-pressed',String(el.dataset.mark === saved));
          refreshCount();
        };
        host.querySelector<HTMLButtonElement>('[data-act="cm-att-undo"]')!.onclick = e => {
          e.stopPropagation();
          if (sameDay(scope)) revert();
          show();
        };
        host.querySelector<HTMLButtonElement>('[data-finish]')!.onclick = () => {
          if (!sameDay(scope)) { u.UI.closeModal(); return; }
          finish();
          show();
        };
      },
    });
  }
  u.UI.act['cm-att-brush'] = (b: HTMLButtonElement) => {
    if (!active()) return;
    brush = b.dataset.mark as Mark;
    for (const el of b.parentElement!.querySelectorAll('button')) el.setAttribute('aria-pressed',String(el === b));
  };
  // Pin each existing mark to the old class before a roster transfer changes its owner.
  u.UI.cmKeepAttendanceBeforeTransfer = (sid: string, cid: string) => {
    for (const [date, records] of Object.entries(u.S.attendance) as [string, Record<string, Mark>][]) {
      if (!records[sid]) continue;
      const scoped = u.S.attendanceByClass ??= {}, sheets = scoped[date] ??= {}, marks = sheets[cid] ??= {};
      marks[sid] = records[sid];
      delete records[sid];
    }
  };
  u.UI.act['cm-att-finish'] = u.UI.act['att-clear'] = finish;
  u.UI.act['cm-att-roster'] = roster;
  u.UI.act['cm-att-undo'] = revert;
  return () => {
    delete u.UI.cmKeepAttendanceBeforeTransfer;
    u.hrRailAtt = originalRail;
    u.attOf = originalDay;
    u.attSum = originalSum;
    u.UI.act['att-clear'] = originalClear;
    u.attDockHTML = originalDock;
    u.onSeatClick = originalClick;
    u.UI.act['cls-mode'] = originalMode;
    for (const key of ['cm-att-brush','cm-att-roster','cm-att-undo','cm-att-finish']) delete u.UI.act[key];
  };
}
