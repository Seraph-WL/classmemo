import { applyMarks, homeworkLabels, type Assignment, type Mark, type MarkChange, type RosterStudent } from '@classmemo/shared';
import { escapeMarkup as esc } from './classroom-model';
import { refreshClassroomRail } from './daily-rail';
import { rosterControls } from './homework-roster';
import type { Upstream } from './runtime';

type ClassRoster = { id: string; name: string; students: RosterStudent[] };
const labels = { ok: homeworkLabels.ok, miss: homeworkLabels.miss, redo: homeworkLabels.redo, good: homeworkLabels.good, none: '未登记' };
type Brush = keyof typeof labels;

export function installClassroomHomework(u: Upstream, copyToolbar: (hw: Assignment) => string) {
  let brush: Brush = 'ok';
  let brushAssignment: string | undefined;
  let undo: { assignmentId: string; classId: string; changes: MarkChange[] } | undefined;

  function current(): Assignment | undefined {
    if (u.UI.page !== 'class' || u.Cls.mode !== 'hw') return;
    return u.curHw(u.curCls()) || undefined;
  }

  function write(expected: Assignment, changes: MarkChange[], undoing = false) {
    const assignment = current();
    if (!assignment || expected.id !== assignment.id || expected.cid !== assignment.cid) return [];
    const applied = applyMarks(assignment.st ||= {}, u.curCls().students, changes);
    if (applied.length) {
      undo = undoing ? undefined : { assignmentId: assignment.id, classId: assignment.cid, changes: applied };
      u.save(true);
      u.drawScene();
      const dock = document.querySelector('.cm-hw-check');
      const tally = dock?.querySelector('.cm-hw-tally');
      const undoButton = dock?.querySelector<HTMLButtonElement>('[data-act="cm-hw-undo"]');
      if (tally && undoButton) {
        tally.innerHTML = tallyText(assignment);
        undoButton.disabled = !reversible(assignment).length;
      } else u.renderDock();
      refreshClassroomRail(u);
    }
    return applied;
  }

  function reversible(assignment: Assignment) {
    if (!undo || undo.assignmentId !== assignment.id || undo.classId !== assignment.cid) return [];
    const members = new Set(u.curCls().students.map((s: RosterStudent) => s.id));
    return undo.changes.filter(change => members.has(change.id) && (assignment.st[change.id] ?? null) === change.after);
  }

  function tallyText(assignment: Assignment) {
    const counts = u.hwCount(assignment);
    return '<span>已交 <b>'+counts.sub+'</b> · </span>未交 <b>'+counts.miss+'</b> · 需订正 <b>'+counts.redo+'</b><span> · 未登记 '+counts.none+'</span>';
  }

  u.UI.cmHomeworkDock = (cls: ClassRoster) => {
    const assignment: Assignment | undefined = u.curHw(cls);
    const create = '<button type="button" class="btn btn-sm btn-dark" aria-label="布置作业" title="布置作业" data-act="hw-new" data-cid="'+esc(cls.id)+'">'+u.ICON.plus+'<span>布置作业</span></button>';
    if (!assignment) return '<div class="subbar cm-hw-check-empty"><span class="muted">这个班还没有布置作业</span>'+create+'</div>';
    if (brushAssignment !== assignment.id) {
      brushAssignment = assignment.id;
      brush = 'ok';
    }
    const options = (u.hwOf(cls.id) as Assignment[]).map(hw =>
      '<option value="'+esc(hw.id)+'"'+(hw.id === assignment.id ? ' selected' : '')+'>'+esc(u.fmtShort(hw.date)+' '+hw.title)+'</option>'
    ).join('');
    const brushes = (Object.keys(labels) as Brush[]).map(key =>
      '<button type="button" data-act="cm-hw-brush" data-mark="'+key+'" aria-pressed="'+(key === brush)+'">'+labels[key]+'</button>'
    ).join('');
    return '<div class="subbar cm-hw-check"><div class="cm-hw-check-head">'+
      '<select class="sel" aria-label="选择作业" title="'+esc(assignment.title)+'" data-chg="cls-hw">'+options+'</select>'+
      '<span class="cm-hw-tally" role="status">'+tallyText(assignment)+'</span>'+
      copyToolbar(assignment)+create+'</div>'+
      '<div class="cm-hw-check-tools"><span class="cm-hw-brush-label">点座位记</span>'+
      '<div class="cm-hw-brushes" role="group" aria-label="点座位登记的作业状态">'+brushes+'</div>'+
      '<button type="button" class="btn btn-sm btn-light" data-act="cm-hw-roster">按名单登记</button>'+
      '<button type="button" class="btn btn-sm btn-ghost" data-act="cm-hw-undo"'+(reversible(assignment).length ? '' : ' disabled')+'>撤销</button></div></div>';
  };

  u.UI.cmMarkHomeworkSeat = (cls: ClassRoster, id: string) => {
    const assignment = current();
    if (!assignment) { u.UI.toast('请先布置作业'); return; }
    if (assignment.cid === cls.id) write(assignment, [{ id, before: assignment.st[id] ?? null, after: brush === 'none' ? null : brush }]);
  };
  const selectAssignment = u.UI.chg?.['cls-hw'];
  if (selectAssignment) u.UI.chg['cls-hw'] = (select: HTMLSelectElement) => {
    const focused = document.activeElement === select;
    selectAssignment(select);
    if (focused) document.querySelector<HTMLSelectElement>('#dock [data-chg="cls-hw"]')?.focus({ preventScroll: true });
  };
  u.UI.act['cm-hw-brush'] = (button: HTMLButtonElement) => {
    const key = button.dataset.mark;
    if (!key || !Object.hasOwn(labels, key) || !current()) return;
    brush = key as Brush;
    for (const b of button.parentElement!.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b === button));
  };
  u.UI.act['cm-hw-undo'] = () => {
    const assignment = current();
    if (!assignment || !undo) return;
    const changes = reversible(assignment).map(c => ({ id: c.id, before: c.after, after: c.before }));
    if (write(assignment, changes, true).length) u.UI.toast('已撤销上次作业登记');
  };
  u.UI.act['cm-hw-check-assignment'] = (button: HTMLButtonElement) => {
    const assignment = u.hwById(button.dataset.id);
    if (!assignment || assignment.cid !== u.curCls()?.id) return;
    u.Cls.hw = assignment.id;
    u.UI.act['cls-mode'](button);
  };
  u.UI.act['cm-hw-roster'] = () => {
    const assignment = current();
    if (!assignment) return;
    const cls: ClassRoster = u.curCls();
    u.UI.modal({
      title: '按名单登记作业',
      cls: 'cm-modal cm-hw-check-dialog', noFocus: true,
      foot: copyToolbar(assignment)+'<button type="button" class="btn btn-dark" data-act="cm-dismiss-modal">完成</button>',
      body: '',
      mount(host: HTMLElement) {
        const scope = document.createElement('small');
        scope.className = 'cm-hw-scope';
        scope.title = scope.textContent = cls.name+' · '+assignment.title;
        host.querySelector('.modal-title')!.after(scope);
        const roster = rosterControls(() => {
          const active = current();
          return active?.id === assignment.id && active.cid === cls.id
            ? { students: u.curCls().students, st: active.st }
            : { students: [], st: {} };
        }, (changes, undoing) => write(assignment, changes, undoing), message => u.UI.toast(message));
        // Keep search and the two action rows steady while the filtered grid changes.
        if (cls.students.length > 12) roster.root.classList.add('cm-hw-long-roster');
        host.querySelector('.modal-body')!.append(roster.root);
        queueMicrotask(() => roster.root.querySelector('input')?.focus({ preventScroll: true }));
      },
      onClose() { document.querySelector<HTMLButtonElement>('#dock [data-act="cm-hw-roster"]')?.focus({ preventScroll: true }); },
    });
  };
  return () => {
    if (selectAssignment) u.UI.chg['cls-hw'] = selectAssignment;
    delete u.UI.cmHomeworkDock;
    delete u.UI.cmMarkHomeworkSeat;
    for (const action of ['cm-hw-check-assignment', 'cm-hw-brush', 'cm-hw-roster', 'cm-hw-undo']) delete u.UI.act[action];
  };
}
