import type { DesktopBridge } from '@classmemo/shared';
import { searchTerm, studentMatch } from '../student-search';
import './assessment-export.css';
import { defaultGreeting, drawGreeting, greetingCardData } from './greeting-card';
import { errorMessage } from '../api';
import { copyFromClick } from '../copy';
import { escapeMarkup as esc } from './classroom-model';
import type { Upstream } from './runtime';
import printStyle from './assessment-export-print.css?inline';

type Row = { sid: string; total: number; subs: Record<string, number | null | undefined> };
type Part = { name: string; full: number; n: number; avg?: number | null; rate?: number | null };
type Assessment = {
  id: string; classIds: string[]; name: string; date: string; scope: string; subject: string; homeroom: boolean;
  full: number; avg: number; pass: number; good: number; parts: Part[]; rows: Row[];
  passLine: number; goodLine: number;
};
type Recipient = {
  label: string; name: string; number: string; className: string; classId: string;
  row: { sid: string; total: number | null; subs: Row['subs'] };
};
const fmt = (value: number, digits = 1) => String(Number(value.toFixed(digits)));
const pct = (rate: number) => fmt(rate * 100) + '%';

export function analysisTarget(u: Upstream): Upstream | undefined {
  const { scope, exam } = u.An;
  const homeroom = scope === 'hr';
  const list = u.anList(scope) as Upstream[];
  // Match the overview, which prefers the last multi-subject test for a homeroom.
  if (exam) return list.find(e => e.id === exam);
  const available = list.filter(e => u.anHas(scope, e));
  return (homeroom && available.filter(e => u.hrMulti(e)).at(-1)) || available.at(-1);
}

function currentAssessment(u: Upstream): Assessment | undefined {
  const { scope, cid } = u.An;
  const homeroom = scope === 'hr';
  const chosen = analysisTarget(u);
  if (!chosen || !u.anHas(scope, chosen)) return;
  const stats = u.anStat(scope, chosen);
  if (!stats.n || !(stats.full > 0)) return;
  const parts: Part[] = homeroom ? stats.subs : stats.parts;
  const subject = homeroom ? parts.length > 1 ? '全科' : parts[0].name : u.ownName();
  const className = homeroom ? u.hrCls().name : cid ? u.clsById(cid).name
    : chosen.cids.length === 1 ? u.clsById(chosen.cids[0]).name : chosen.cids.length + ' 个班合计';
  return {
    id: chosen.id, classIds: homeroom ? [u.hrCls().id] : cid ? [cid] : chosen.cids,
    name: chosen.name, date: chosen.date, homeroom, subject, scope: className + ' · ' + subject,
    full: stats.full, avg: stats.avg, pass: stats.pass, good: stats.good,
    parts, rows: homeroom ? stats.table : stats.rows,
    passLine: u.thrLine(stats.full, 'pass'), goodLine: u.thrLine(stats.full, 'good'),
  };
}

function page(body: string) {
  return '<html lang="zh-CN"><head><style>' + printStyle + '</style></head><body>' + body + '</body></html>';
}
function header(title: string, test: Assessment, scope: string) {
  return '<header><div><span>ClassMemo　/　' + title + '</span><span>' + esc(test.date) + '</span></div>' +
    '<h1>' + esc(test.name) + '</h1><p>' + esc(scope) + '　·　满分 ' + fmt(test.full, 2) + ' 分</p></header>';
}
function bar(rate: number | undefined | null) {
  if (rate == null || !Number.isFinite(rate)) return '—';
  return '<div class="bar"><i><b style="width:' + pct(Math.min(1, Math.max(0, rate))) + '"></b></i><span>' + pct(rate) + '</span></div>';
}
function stat(label: string, value: string) {
  return '<div><small>' + label + '</small><b>' + value + '</b></div>';
}

export function assessmentBrief(test: Assessment) {
  const { rows, parts, full, passLine, goodLine } = test;
  const band = full * 0.05;
  const near = (line: number) => rows.filter(r => r.total < line && r.total >= line - band).length;
  const incomplete = rows.filter(r => parts.some(p => !Number.isFinite(r.subs[p.name]))).length;
  const groups = [
    { label: '优秀', range: '≥ ' + fmt(goodLine, 2), n: rows.filter(r => r.total >= goodLine).length },
    { label: '及格至优秀线以下', range: fmt(passLine, 2) + ' 至 < ' + fmt(goodLine, 2),
      n: rows.filter(r => r.total >= passLine && r.total < goodLine).length },
    { label: '未达及格线', range: '< ' + fmt(passLine, 2), n: rows.filter(r => r.total < passLine).length },
  ];
  return page(header('学情简报', test, test.scope) +
    '<div class="stats">' + stat('参考人数', rows.length + ' 人') + stat('平均分', fmt(test.avg)) +
      stat('及格率', pct(test.pass)) + stat('优秀率', pct(test.good)) + '</div>' +
    '<section><h2>成绩分布</h2><table><thead><tr><th>分组</th><th>分数</th><th>人数</th><th class="chart">占比</th></tr></thead><tbody>' +
    groups.map(g => '<tr><td>' + g.label + '</td><td>' + esc(g.range) + '</td><td>' + g.n + '</td><td>' + bar(g.n / rows.length) + '</td></tr>').join('') +
    '</tbody></table><div class="notes"><b>临界生统计</b>及格临界 ' + near(passLine) + ' 人　·　优秀临界 ' + near(goodLine) + ' 人' +
    '<p>距离相应分数线不超过 ' + fmt(band, 2) + ' 分（满分的 5%），尚未达到该线。</p></div></section>' +
    '<h2>' + (test.homeroom ? '各科' : '分项') + '得分率</h2>' +
    '<table><thead><tr><th>' + (test.homeroom ? '科目' : '项目') + '</th><th>人数</th><th>平均分</th><th>满分</th><th class="chart">得分率</th></tr></thead><tbody>' +
    parts.map(p => '<tr><td>' + esc(p.name) + '</td><td>' + p.n + '</td><td>' + (p.avg == null ? '—' : fmt(p.avg)) + '</td><td>' + fmt(p.full, 2) +
      '</td><td>' + bar(p.rate) + '</td></tr>').join('') +
    '</tbody></table><footer>总分统计只计有分数的学生，分项按各项实际录分人数计算。' +
    (incomplete ? '其中 ' + incomplete + ' 人有缺考或未录分项，总分仅累计已录分数。' : '') +
    '<br>供教研和家长会使用，本简报只列汇总数据。</footer>');
}

function feedback(test: Assessment, { row, name, className }: Recipient) {
  const scores = test.parts.map(part => {
    const value = row.subs[part.name];
    return { ...part, text: value === null ? '缺考' : Number.isFinite(value) ? fmt(value!, 2) : '未录入' };
  });
  const partial = scores.some(p => !Number.isFinite(row.subs[p.name]));
  const total = row.total == null ? (scores.every(p => p.text === '缺考') ? '缺考' : '暂无成绩')
    : (partial ? '已录合计 ' : '总分 ') + fmt(row.total, 2) + ' / ' + fmt(test.full, 2);
  const scope = className + ' · ' + test.subject;
  const note = partial && row.total != null ? '本次有缺考或未录入的项目，合计只包含已录分数。' : '';
  const text = [test.name + ' · ' + test.date, scope, name + '　' + total,
    ...scores.map(p => p.name + '　' + p.text + ' / ' + fmt(p.full, 2)), note].filter(Boolean).join('\n');
  const article = '<article class="slip">' + header('个人成绩反馈条', test, scope) +
    '<div class="summary"><b>' + esc(name) + '</b><strong>' + total + '</strong></div>' +
    '<table><thead><tr><th>' + (test.homeroom ? '科目' : '项目') + '</th><th>得分</th><th>满分</th></tr></thead><tbody>' +
    scores.map(p => '<tr><td>' + esc(p.name) + '</td><td>' + p.text + '</td><td>' + fmt(p.full, 2) + '</td></tr>').join('') +
    '</tbody></table><p>' + note + '</p><p>请仅与学生本人和家长分享。</p></article>';
  return { text, article, total, scores };
}

async function output(u: Upstream, bridge: DesktopBridge, button: HTMLButtonElement, html: string, title: string, format: 'pdf' | 'print') {
  button.disabled = true;
  try {
    const result = await bridge.printDocument({ html, title: title.slice(0, 72), format });
    if (!result.cancelled) u.UI.toast(format === 'pdf' ? '已导出 PDF' : '已发送到打印机');
  } catch (error) { u.UI.toast(errorMessage(error)); }
  finally { button.disabled = false; }
}

function chooseRecipient(u: Upstream, bridge: DesktopBridge, test: Assessment) {
  const students: Recipient[] = [];
  const exam = u.examById(test.id);
  if (!exam) return u.UI.toast('找不到这场考试，请重新选择。');
  const scores = new Map(test.rows.map(row => [row.sid, row]));
  // The statistical table omits missing scores. A printed class set must still
  // have a page for every student, with absences distinct from zero marks.
  for (const classId of new Set(test.classIds)) {
    const cls = u.clsById(classId);
    if (!cls) continue;
    for (const student of u.studentsOf(classId)) {
      const row = scores.get(student.id) || {
        sid: student.id, total: null,
        subs: test.homeroom ? u.hrRow(exam, student.id) : exam.scores[student.id] || {},
      };
      students.push({
        classId, row, name: student.name, number: String(student.no ?? ''), className: cls.name,
        label: [cls.name, student.no, u.stuNm(student)].filter(Boolean).join(' · '),
      });
    }
  }
  if (!students.length) return u.UI.toast('本场考试没有可导出的学生成绩。');
  u.UI.modal({
    title: '单人成绩反馈条', cls: 'cm-modal cm-feedback-dialog',
    body: '<div class="cm-feedback-picker">' +
      '<input type="search" class="inp" aria-label="查找学生" placeholder="姓名、拼音或学号" autocomplete="off" autofocus>' +
      '<select class="inp" name="assessment-recipient" aria-label="学生"></select></div>' +
      '<div class="cm-feedback-pager"><button class="btn btn-light btn-sm" type="button" data-step="-1" aria-keyshortcuts="Alt+ArrowLeft" title="上一位（Alt + ←）">上一位</button>' +
      '<span role="status"></span><button class="btn btn-light btn-sm" type="button" data-step="1" aria-keyshortcuts="Alt+ArrowRight" title="下一位（Alt + →）">下一位</button></div>' +
      '<textarea readonly class="ta" rows="9" aria-label="反馈条预览"></textarea>' +
      '<p class="cm-hint">仅含当前学生的成绩。分享前请核对姓名和班级。</p>' +
      '<details class="cm-greeting"><summary>寄语卡 · PNG 图片</summary>' +
      '<label class="cm-field">给这位学生的寄语<input class="inp" name="greeting" maxlength="60"></label>' +
      '<div><button type="button" class="btn btn-sm btn-light" data-feedback="png-batch">导出全班寄语卡</button>' +
      '<button type="button" class="btn btn-sm btn-dark" data-feedback="png">导出此人寄语卡</button></div>' +
      '<p class="cm-hint">每人一张，以姓名命名。未单独填写的学生使用默认寄语。</p></details>' +
      '<div class="cm-feedback-batch"><span></span><button type="button" class="btn btn-sm btn-light" data-feedback="batch">导出全班 PDF</button></div>',
    foot: '<button class="btn btn-light" data-act="modal-close">关闭</button>' +
      '<button class="btn btn-light" data-feedback="copy">复制反馈条</button>' +
      '<button class="btn btn-light" data-feedback="print">打印</button>' +
      '<button class="btn btn-dark" data-feedback="pdf">导出此人 PDF</button>',
    mount(host: HTMLElement) {
      const search = host.querySelector<HTMLInputElement>('input[type=search]')!;
      const select = host.querySelector<HTMLSelectElement>('[name="assessment-recipient"]')!;
      const preview = host.querySelector<HTMLTextAreaElement>('textarea')!;
      const status = host.querySelector<HTMLElement>('.cm-feedback-pager [role=status]')!;
      const prev = host.querySelector<HTMLButtonElement>('[data-step="-1"]')!;
      const next = host.querySelector<HTMLButtonElement>('[data-step="1"]')!;
      const actions = host.querySelectorAll<HTMLButtonElement>('[data-feedback]');
      const batch = host.querySelector<HTMLElement>('.cm-feedback-batch span')!;
      const greeting = host.querySelector<HTMLInputElement>('[name=greeting]')!;
      const messages = new Map<string,string>();
      greeting.placeholder = defaultGreeting;
      greeting.oninput = () => { if (selected()) messages.set(selected().row.sid, greeting.value); };
      let matches: Recipient[] = [];
      let busy = false;
      const selected = () => matches[select.selectedIndex];
      const roster = (student: Recipient) => students.filter(item => item.classId === student.classId);
      function update() {
        const student = selected();
        search.disabled = busy;
        greeting.disabled = busy || !student;
        greeting.value = student ? messages.get(student.row.sid) || '' : '';
        select.disabled = busy || !student;
        prev.disabled = busy || select.selectedIndex < 1;
        next.disabled = busy || !student || select.selectedIndex + 1 >= matches.length;
        actions.forEach(button => { button.disabled = busy || !student; });
        status.textContent = student ? (select.selectedIndex + 1) + ' / ' + matches.length + ' 人' : '没有匹配的学生';
        batch.textContent = student ? student.className + ' · ' + roster(student).length + ' 人，每人一页，仅供分发打印' : '';
        preview.value = student ? feedback(test, student).text : '';
        preview.rows = Math.max(5, preview.value.split('\n').length);
        preview.scrollTop = 0;
      }
      function filter() {
        const term = searchTerm(search.value);
        matches = term ? students.map(student => ({ student, rank: studentMatch(student.name, student.number, term) }))
          .filter(item => Number.isFinite(item.rank)).sort((a, b) => a.rank - b.rank).map(item => item.student) : students;
        select.replaceChildren(...matches.map(item => new Option(item.label, item.row.sid)));
        if (matches.length) select.selectedIndex = 0;
        update();
      }
      function move(delta: number) {
        const index = select.selectedIndex + delta;
        if (busy || !matches[index]) return;
        select.selectedIndex = index;
        update();
      }
      prev.onclick = () => move(-1);
      next.onclick = () => move(1);
      select.onchange = update;
      search.oninput = filter;
      // Listen on the current dialog, not the persistent modal host.
      const dialog = search.closest<HTMLElement>('[role=dialog]') || host;
      dialog.onkeydown = event => {
        if (event.isComposing || event.ctrlKey || event.metaKey || event.shiftKey || busy) return;
        const arrow = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
        const editing = [search, preview, select, greeting].includes(event.target as HTMLInputElement);
        const fromSearch = event.target === search && (event.key === 'ArrowUp' || event.key === 'ArrowDown');
        if (!fromSearch && !(arrow && (event.altKey || !editing))) return;
        event.preventDefault();
        event.stopPropagation();
        move(event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1);
      };
      filter();
      actions.forEach(button => {
        button.onclick = async () => {
          const student = selected();
          if (!student || busy) return;
          const mode = button.dataset.feedback;
          const { article, text } = feedback(test, student);
          if (mode === 'copy') {
            if (copyFromClick(text)) u.UI.toast('已复制这位学生的反馈条');
            else { preview.select(); u.UI.toast('请按 Ctrl/Cmd + C 复制选中的反馈条'); }
            return;
          }
          if ((mode === 'png' || mode === 'png-batch') && bridge.exportGreetings) {
            busy = true;
            update();
            const allCards = mode === 'png-batch';
            const recipients = allCards ? roster(student) : [student];
            try {
              const cards = [];
              for (const item of recipients) {
                if (!button.isConnected) return;
                const values = greetingCardData(test, item, feedback(test,item), messages.get(item.row.sid) || '');
                cards.push(drawGreeting(values));
                if (cards.length % 3 === 0) {
                  status.textContent = '正在绘制 ' + cards.length + ' / ' + recipients.length;
                  await new Promise(resolve => setTimeout(resolve, 0));
                }
              }
              if (!button.isConnected) return;
              const result = await bridge.exportGreetings(student.className, cards, allCards);
              if (!result.cancelled) u.UI.toast('已导出 ' + recipients.length + ' 张寄语卡');
            } catch (error) { u.UI.toast(errorMessage(error)); }
            finally { busy = false; update(); }
            return;
          }
          const all = mode === 'batch';
          const html = all ? page('<main class="class-slips">' +
            roster(student).map(item => feedback(test, item).article).join('') + '</main>') : page(article);
          const title = all ? student.className + '-全班反馈条合集-' + test.name : student.name + '-个人成绩反馈条-' + test.name;
          busy = true;
          update();
          try {
            await output(u, bridge, button, html, title, mode === 'print' ? 'print' : 'pdf');
          } finally {
            busy = false;
            update();
            if (button.isConnected) button.focus({ preventScroll: true });
          }
        };
      });
    },
  });
}

export function installAssessmentExports(u: Upstream, bridge: DesktopBridge, main: HTMLElement) {
  const head = main.querySelector('.an-page .page-head');
  if (!head) return;
  head.querySelectorAll('[data-assessment-export]').forEach(button => button.remove());
  const test = currentAssessment(u);
  if (!test) return;
  const before = head.querySelector('[data-act="ai-tpl"]');
  for (const kind of ['brief', 'feedback']) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-light';
    button.dataset.assessmentExport = kind;
    button.textContent = kind === 'brief' ? '学情简报 PDF' : '单人成绩反馈条';
    button.title = test.name + ' · ' + test.scope + (kind === 'brief' ? ' · 供教研和家长会使用，仅含汇总数据' : '');
    button.onclick = () => {
      if (kind === 'feedback') chooseRecipient(u, bridge, test);
      else void output(u, bridge, button, assessmentBrief(test), test.name + '-' + test.scope + '-学情简报', 'pdf');
    };
    head.insertBefore(button, before);
  }
}
