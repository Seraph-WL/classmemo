import { homeworkLabels, type WorkbenchState } from '@classmemo/shared';
import { escapeMarkup } from './classroom-model';
import { archivedContent, type TermArchive, type TermClass } from './term-model';

const esc = (value: unknown) => escapeMarkup(String(value ?? ''));
const attendanceLabels: Record<string,string> = { present: '出勤', late: '迟到', absent: '缺勤', leave: '请假' };
const weekdays = ['','周一','周二','周三','周四','周五','周六','周日'];
const join = (...values: unknown[]) => values.filter(Boolean).join(' · ');

function scores(row: Record<string,unknown> = {}) {
  return Object.entries(row).map(([part, score]) => part + ' ' + (score ?? '缺考')).join('，');
}

function section(name: string, lines: string[], open = false) {
  return '<details' + (open && lines.length ? ' open' : '') + '><summary>' + name + ' · ' + lines.length + '</summary>' +
    (lines.length ? '<ul>' + lines.map(line => '<li>' + line + '</li>').join('') + '</ul>' : '<p>没有记录</p>') + '</details>';
}

export function showTermHistory(target: HTMLElement, state: WorkbenchState, archive: TermArchive) {
  const content = archivedContent(state, archive.id);
  const { classes } = archive;
  // Match the native mapper when a student joins another class after roll call.
  const owner = new Map<string, string>();
  for (const cls of classes) for (const student of cls.students) {
    if (cls.id === archive.hr || !owner.has(student.id)) owner.set(student.id, cls.id);
  }
  const period = (pid: string) => pid === '*' ? '全天' : archive.periods.find(p => p.id === pid)?.name || pid;
  function slot(key: string) {
    const [day,pid] = key.split('|');
    return join(weekdays[Number(day)],period(pid));
  }
  function showClass(cls?: TermClass) {
    const students = cls?.students || [];
    const name = (sid: string) => students.find(row => row.id === sid)?.name || '原班学生';
    const exams = content.exams.filter(ex => !ex.cids?.length || ex.cids.includes(cls?.id));
    const assignments = content.hw.filter(h => h.cid === cls?.id);
    const attendance = [...new Set([...Object.keys(content.attendance), ...Object.keys(content.attendanceByClass)])].sort().reverse();
    const progress = content.prog[cls?.id || ''] || {};
    const timetable = Object.entries(content.tt).filter(([,v]) => !v.cid || v.cid === cls?.id)
      .map(([key, v]) => esc(join(slot(key), v.kind, v.room, v.note)));
    for (const [key, v] of Object.entries(content.ctt[cls?.id || ''] || {})) timetable.push(esc(join(slot(key), v)));
    const duty = Object.entries<string[]>(content.duty[cls?.id || ''] || {}).map(([day, ids]) => esc(join(weekdays[Number(day)], ids.map(name).join('、'))));
    const board = cls?.cmChalkboard;
    const notes = [archive.boardLeft, cls?.id === archive.hr && archive.hrNote, board?.left, board?.right, board?.screen].filter(Boolean);
    const list = target.querySelector<HTMLElement>('[data-term-details]')!;
    list.innerHTML = section('学生名单', students.map(s => esc(join(s.no,s.name)))) +
      section('成绩', exams.map(ex => {
        const rows = students.flatMap(s => {
          const line = join(scores(ex.scores?.[s.id]),scores(ex.ss?.[s.id]));
          return line ? [esc(join(s.no,s.name,line))] : [];
        });
        return '<details><summary>' + esc(join(ex.date,ex.name,rows.length + ' 人有记录')) + '</summary><p>' + rows.join('<br>') + '</p></details>';
      }), true) +
      section('作业', assignments.map(h => {
        const labels: Record<string,string> = homeworkLabels;
        const names = students.map(s => esc(join(s.no,s.name, labels[h.st?.[s.id]] || '未登记')));
        return '<details><summary>' + esc(join(h.date,h.title,h.due && h.due + ' 截止')) + '</summary><p>' +
          (h.note ? esc(h.note) + '<br>' : '') + names.join('<br>') + '</p></details>';
      })) +
      section('教学进度', content.units.map(unit => esc(join(unit.name, unit.hours + ' 课时',progress[unit.id] || '未完成')))) +
      section('周课表', timetable) +
      section('调课与停课', content.changes.filter(c => !c.cid || c.cid === cls?.id)
        .map(c => esc(join(c.date,period(c.pid),c.act === 'cancel' ? '停课' : c.kind,c.room,c.note)))) +
      section('考勤', attendance.flatMap(day => {
        const scoped = content.attendanceByClass[day]?.[cls?.id || ''];
        const entries = students.flatMap(s => {
          const status = scoped?.[s.id] ?? (owner.get(s.id) === cls?.id ? content.attendance[day]?.[s.id] : undefined);
          return status ? [s.name + ' ' + attendanceLabels[status]] : [];
        });
        return entries.length ? [esc(join(day, entries.join('、')))] : [];
      })) +
      section('课堂积分',content.points.filter(row => row.cid === cls?.id).map(p => esc(join(
        new Date(p.t).toLocaleDateString('zh-CN'),name(p.sid),p.r,String(p.d))))) +
      section('值日安排',duty) + section('黑板与留言',notes.map(esc));
  }
  const dates = [archive.termStart, archive.termEnd].filter(Boolean).join(' 至 ');
  const countdown = archive.countdown?.date && [archive.countdown.label || '倒计时', archive.countdown.date].join(' ');
  const summary = join(archive.grade, dates, countdown);
  target.innerHTML = (summary ? '<p>' + esc(summary) + '</p>' : '') +
    '<p class="panel-sub">归档时的只读记录，查阅不会切换当前学期。</p>' +
    '<div class="cm-term-buttons">' + classes.map((c,i) => '<button class="btn btn-light btn-sm" type="button" aria-pressed="' +
      (i === 0) + '">' + esc(c.name) + '</button>').join('') + '</div><div data-term-details></div>';
  const buttons = target.querySelectorAll<HTMLButtonElement>('button');
  buttons.forEach((button,i) => button.onclick = () => {
    buttons.forEach(b => b.setAttribute('aria-pressed', String(b === button)));
    showClass(classes[i]);
  });
  showClass(classes[0]);
}
