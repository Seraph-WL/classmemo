import { escapeMarkup as esc } from './classroom-model';
import type { SeatGrade } from './ink-furniture';
import type { Upstream } from './runtime';

type Mode = 'score' | 'rank';
type Student = { id: string };
type Classroom = { id: string; students: Student[] };
type Subject = { name: string; own?: boolean };
type Scores = Record<string, Record<string, number | null | undefined>>;
type Exam = { id: string; name: string; parts: Subject[]; scores: Scores; ss?: Scores };
type Result = { total: number; rank: number; crank?: number };
type Ranks = {
  m: Record<string, Result>; key: 'rank' | 'crank'; n: number; full: boolean;
  prev: { m: Record<string, Result> } | null;
};
const number = new Intl.NumberFormat('zh-CN', { useGrouping: false, maximumFractionDigits: 6 });
const modes = { score: '分数', rank: '班内名次' } as const;

function passRatio(u: Upstream, full: number) {
  const percent = u.S.settings.thr?.pass;
  return Number.isFinite(full) && full > 0 && Number.isFinite(percent) && percent >= 0 && percent <= 100
    ? percent / 100 : undefined;
}

// Use the same cells as the entry grid, including the teacher's individual
// scoring parts within a homeroom exam. Its subject subtotal can hide missing parts.
function cellsOf(u: Upstream, ex: Exam, homeroom: boolean) {
  const subjects: Subject[] = homeroom ? u.hrSubs(ex) : [{ name: '', own: true }];
  const columns = subjects.flatMap(subject => subject.own
    ? ex.parts.map(part => ({ rows: ex.scores, name: part.name }))
    : [{ rows: ex.ss, name: subject.name }]);
  return (sid: string) => columns.map(column => column.rows?.[sid]?.[column.name]);
}

export function classroomGradeSeats(u: Upstream, cls: Classroom, ex: Exam, mode: Mode): Record<string, SeatGrade> {
  const ranks: Ranks = u.gradeRank(cls, ex);
  const full: number = ranks.full ? u.hrFull(ex) : u.exFull(ex);
  const threshold = passRatio(u, full);
  const cells = cellsOf(u, ex, ranks.full);
  const previous: Exam | null = ranks.prev && (ranks.full ? u.hrPrev(ex) : u.prevExam(ex, cls.id));
  const previousCells = previous && cellsOf(u, previous, ranks.full);
  const grades: Record<string, SeatGrade> = Object.create(null);

  for (const { id } of cls.students) {
    const values = cells(id);
    const pending = values.filter(v => v !== null && !Number.isFinite(v)).length;
    const absent = values.filter(v => v === null).length;
    const row = ranks.m[id];
    if (!row) {
      const label = absent && absent === values.length ? '缺考' : absent ? '部分录入' : '未录';
      grades[id] = { label, description: label === '部分录入' ? `${absent} 项缺考，${pending} 项未录` : label };
      continue;
    }
    const rank = row[ranks.key]!;
    const points = number.format(row.total) + '分';
    const result = mode === 'score' ? points : '第' + rank + '名';
    const label = absent ? '部分缺考' : (pending ? '暂' : '') + result;
    const subtotal = pending ? '暂计' : absent ? '已考合计' : '';
    const note = [subtotal + points, '班内第' + rank + '名', '共' + ranks.n + '人有成绩'];
    if (pending) note.push(pending + '项未录');
    if (absent) note.push(absent + '项缺考');
    if (full > 0) note.push('满分' + number.format(full) + '分');
    const grade: SeatGrade = { label, description: '' };
    if (mode === 'score' && !pending && !absent && full > 0) {
      grade.ratio = Math.max(0, Math.min(1, row.total / full));
      grade.passRatio = threshold;
      if (threshold !== undefined && row.total < full * threshold) note.push('低于及格线');
    }
    const oldRank = ranks.prev?.m[id]?.[ranks.key];
    if (oldRank && Math.abs(oldRank - rank) >= 5 && !pending && !absent && previousCells?.(id).every(Number.isFinite)) {
      const change = oldRank - rank;
      if (mode === 'rank') grade.trend = (change > 0 ? '↑' : '↓') + Math.abs(change);
      note.push('较上次' + (change > 0 ? '上升' : '下降') + Math.abs(change) + '名');
    }
    grade.description = note.join('，');
    grades[id] = grade;
  }
  return grades;
}

export function installClassroomGrades(u: Upstream) {
  let mode: Mode = 'score';
  function selected(cls: Classroom): Exam | undefined {
    const chosen = u.curGradeExam(cls);
    if (chosen) return chosen;
    // The upstream default can skip a homeroom exam of a single, non-taught subject.
    const newestFirst: Exam[] = u.gradeExams(cls).slice().reverse();
    const recorded = newestFirst.find(ex => u.gradeRank(cls, ex).n > 0);
    const fallback = recorded ?? newestFirst[0];
    if (fallback) u.Cls.exam = fallback.id;
    return fallback;
  }
  u.UI.cmGradeSeats = (cls: Classroom) => {
    const ex = selected(cls);
    return ex ? classroomGradeSeats(u, cls, ex, mode) : null;
  };
  u.UI.cmGradeDock = (cls: Classroom) => {
    const ex = selected(cls);
    if (!ex) return '<div class="subbar cm-grade-dock"><span>这个班还没有考试</span>' +
      '<button type="button" class="btn btn-dark btn-sm" data-act="go" data-page="scores">去录入成绩</button></div>';
    const exams: Exam[] = u.gradeExams(cls).slice().reverse();
    const options = exams.map(item => '<option value="' + esc(item.id) + '"' + (item.id === ex.id ? ' selected' : '') + '>' + esc(item.name) + '</option>').join('');
    const switches = (Object.keys(modes) as Mode[]).map(key =>
      '<button type="button" data-act="cm-grade-mode" data-mode="' + key + '" aria-pressed="' + (key === mode) + '">' + modes[key] + '</button>').join('');
    const ranks: Ranks = u.gradeRank(cls, ex);
    const full: number = ranks.full ? u.hrFull(ex) : u.exFull(ex);
    const threshold = passRatio(u, full);
    const subjects: Subject[] = ranks.full ? u.hrSubs(ex) : [];
    const summary = subjects.length > 1 ? subjects.length + ' 科总分 · ' : '';
    const context = mode === 'score'
      ? summary + '满分 ' + number.format(full) + ' 分' + (threshold === undefined ? '' : ' · 及格线 ' + number.format(full * threshold) + ' 分')
      : summary + '本班 ' + ranks.n + ' 人有成绩';
    return '<div class="subbar cm-grade-dock"><select class="sel" data-chg="grade-exam" aria-label="选择考试" title="' + esc(ex.name) + '">' + options + '</select>' +
      '<div class="cm-grade-switch" role="group" aria-label="座位显示">' + switches + '</div>' +
      '<span class="cm-grade-context">' + context + '</span>' +
      '<button type="button" class="btn btn-sm btn-light" data-act="go-analysis" data-exam="' + esc(ex.id) + '" data-cid="' + esc(cls.id) + '">完整分析</button></div>';
  };
  u.UI.act['cm-grade-mode'] = (button: HTMLButtonElement) => {
    const choice = button.dataset.mode;
    if (u.UI.page !== 'class' || u.Cls.mode !== 'grade' || (choice !== 'score' && choice !== 'rank') || choice === mode) return;
    mode = choice;
    u.drawScene();
    u.renderDock();
    document.querySelector<HTMLButtonElement>('#dock .cm-grade-switch [aria-pressed="true"]')?.focus({ preventScroll: true });
  };
  const selectExam = u.UI.chg?.['grade-exam'];
  if (selectExam) u.UI.chg['grade-exam'] = (select: HTMLSelectElement) => {
    const focused = document.activeElement === select;
    selectExam(select);
    if (focused) document.querySelector<HTMLSelectElement>('#dock [data-chg="grade-exam"]')?.focus({ preventScroll: true });
  };
  return () => {
    if (selectExam) u.UI.chg['grade-exam'] = selectExam;
    delete u.UI.act['cm-grade-mode'];
    delete u.UI.cmGradeDock;
    delete u.UI.cmGradeSeats;
  };
}
