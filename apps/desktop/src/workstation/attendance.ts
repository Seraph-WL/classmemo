import type { RosterStudent } from '@classmemo/shared';
import { escapeMarkup as esc } from './classroom-model';
import { sortedRoster } from './homework-roster';
import type { Upstream } from './runtime';
import './attendance.css';

const labels = { late: '迟到', absent: '缺勤', leave: '请假', present: '出勤' };
type Mark = keyof typeof labels;
type Change = { id: string; before: Mark; after: Mark };
type Edit = { classId: string; date: string; changes: Change[] };
const marks = Object.keys(labels) as Mark[];

export function installAttendance(u: Upstream) {
  const originalDock = u.attDockHTML, originalClick = u.onSeatClick, originalMode = u.UI.act['cls-mode'];
  if (!originalDock || !originalClick) return () => {};
  let brush: Mark = 'late';
  let undo: Edit | undefined;
  const day = () => u.Cls.attDate || u.todayStr();
  const active = () => {
    const cls = u.curCls();
    return u.UI.page === 'class' && u.Cls.mode === 'att' && cls && u.isHr(cls.id) ? cls : undefined;
  };
  const statusOf = (id: string): Mark => u.attOf(day())[id] || 'present';
  const sameDay = (edit: Edit) => active()?.id === edit.classId && day() === edit.date;
  const canUndo = () => undo && sameDay(undo);
  function write(changes: Change[]) {
    const records = u.S.attendance[day()] ??= {};
    for (const { id, after } of changes) {
      if (after === 'present') delete records[id];
      else records[id] = after;
    }
    u.save(true);
    u.renderDock();
    u.drawScene();
    u.Cls.renderRail();
  }
  function mark(id: string, after: Mark) {
    const cls = active(), before = statusOf(id);
    if (!cls?.students.some((s: RosterStudent) => s.id === id) || before === after) return;
    const changes = [{id, before, after}];
    undo = {classId:cls.id,date:day(),changes};
    write(changes);
  }
  function revert() {
    if (!undo || !sameDay(undo)) return;
    const ids = new Set(active().students.map((s: RosterStudent) => s.id));
    const changes = undo.changes.filter(c => ids.has(c.id) && statusOf(c.id) === c.after)
      .map(c => ({id:c.id,before:c.after,after:c.before}));
    undo = undefined;
    if (changes.length) write(changes);
    else u.renderDock();
    u.UI.toast(changes.length ? '已撤销上次考勤登记' : '记录已变更，已保留最新状态');
  }
  function buttons(selected: Mark, counts?: Record<Mark, number>) {
    return marks.map(key => {
      const action = counts ? ' data-act="cm-att-brush"' : '';
      const count = counts && key !== 'present' && counts[key] ? '<small> '+counts[key]+'</small>' : '';
      return '<button type="button" data-mark="'+key+'"'+action+' aria-label="'+labels[key]+
        '" aria-pressed="'+(key === selected)+'">'+labels[key]+count+'</button>';
    }).join('');
  }
  const undoButton = () => '<button class="btn btn-sm btn-ghost" data-act="cm-att-undo"'+(canUndo() ? '' : ' disabled')+'>撤销</button>';
  u.attDockHTML = (cls: Upstream) => {
    const sum = u.attSum(cls,day());
    return '<div class="subbar cm-att-dock"><input type="date" required class="inp" data-chg="att-date" aria-label="考勤日期" value="'+esc(day())+'">'+
      '<span>实到 <b>'+sum.present+'</b> / '+sum.total+'</span><div class="cm-att-brush"><span>点座位记</span>'+
      '<div class="cm-att-marks" role="group" aria-label="点座位登记的状态">'+buttons(brush,sum)+'</div></div>'+
      '<button class="btn btn-light btn-sm" data-act="cm-att-roster">按名单登记</button>'+undoButton()+'</div>';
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
        '<button class="btn btn-sm btn-ghost" data-clear>全班出勤</button>'+undoButton()+'</div>',
      mount(host: HTMLElement) {
        const search = host.querySelector<HTMLInputElement>('input[type=search]')!;
        const list = host.querySelector<HTMLElement>('.cm-att-list')!;
        function refreshCount() {
          const sum = u.attSum(active(),day());
          host.querySelector('[data-tally]')!.textContent = '实到 '+sum.present+' / '+sum.total;
          host.querySelector<HTMLButtonElement>('[data-clear]')!.disabled = !sum.total || (!!u.S.attendance[day()] && !(sum.absent || sum.late || sum.leave));
          host.querySelector<HTMLButtonElement>('[data-act="cm-att-undo"]')!.disabled = !canUndo();
        }
        function show() {
          if (!sameDay(scope)) { u.UI.closeModal(); return; }
          refreshCount();
          const rows = sortedRoster(active().students,search.value,'no');
          list.innerHTML = rows.map(s => '<div class="cm-att-row" data-student="'+esc(s.id)+'"><div><b>'+esc(s.name)+'</b><small>'+
            esc(String(s.no || ''))+'</small></div><div class="cm-att-marks" role="group" aria-label="'+esc(s.name)+'的考勤">'+
            buttons(statusOf(s.id))+'</div></div>').join('') || '<p class="muted">'+(search.value ? '没有找到这位学生' : '班级还没有学生')+'</p>';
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
          for (const el of row.querySelectorAll<HTMLButtonElement>('button')) el.setAttribute('aria-pressed',String(el.dataset.mark === statusOf(id)));
          refreshCount();
        };
        host.querySelector<HTMLButtonElement>('[data-act="cm-att-undo"]')!.onclick = e => {
          e.stopPropagation();
          if (sameDay(scope)) revert();
          show();
        };
        host.querySelector<HTMLButtonElement>('[data-clear]')!.onclick = () => {
          if (!sameDay(scope)) { u.UI.closeModal(); return; }
          const changes: Change[] = active().students.map((s: RosterStudent) => ({id:s.id,before:statusOf(s.id),after:'present'}))
            .filter((c: Change) => c.before !== c.after);
          if (!changes.length) {
            if (active().students.length && !u.S.attendance[day()]) {
              write([]);
              refreshCount();
              u.UI.toast('已登记全班出勤');
            }
            return;
          }
          u.UI.confirm('将全班记为出勤？',esc(cls.name)+' · '+esc(scope.date)+'，将清除 '+changes.length+' 人的异常考勤。','全班出勤',() => {
            u.UI.closeModal();
            if (!sameDay(scope)) return;
            const ids = new Set(active().students.map((s: RosterStudent) => s.id));
            const applied = changes.filter(c => ids.has(c.id) && statusOf(c.id) === c.before);
            if (applied.length) { undo = {...scope,changes:applied}; write(applied); }
            roster();
          });
        };
      },
    });
  }
  u.UI.act['cm-att-brush'] = (b: HTMLButtonElement) => {
    if (!active()) return;
    brush = b.dataset.mark as Mark;
    for (const el of b.parentElement!.querySelectorAll('button')) el.setAttribute('aria-pressed',String(el === b));
  };
  u.UI.act['cm-att-roster'] = roster;
  u.UI.act['cm-att-undo'] = revert;
  return () => {
    u.attDockHTML = originalDock;
    u.onSeatClick = originalClick;
    u.UI.act['cls-mode'] = originalMode;
    for (const key of ['cm-att-brush','cm-att-roster','cm-att-undo']) delete u.UI.act[key];
  };
}
