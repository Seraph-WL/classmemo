import { escapeMarkup as esc } from './classroom-model';
import type { Upstream } from './runtime';
import './parent-evidence.css';

type Evidence = { id: string; date: string; source: string; text: string };
type ParentForm = { student: string; reason: string; channel: string; detail: string; references?: string[] };
type Student = { id: string; name: string };
type State = {
  classes: { id?: string; name?: string; students: Student[] }[];
  settings?: { hr?: string };
  attendance: Record<string, Record<string, unknown>>;
  attendanceByClass?: Record<string, Record<string, Record<string, unknown>>>;
  hw: { id: string; title: string; date: string; due?: string; st?: Record<string, unknown> }[];
  records: { id: string; sid?: string; date: string; source?: string; type?: string; reason?: string; text?: string }[];
};

function line(fact: Evidence) { return fact.date + ' · ' + fact.source + ' · ' + fact.text; }

export function parentEvidence(state: State, sid: string): Evidence[] {
  const roster = state.classes.flatMap(cls => cls.students);
  const student = roster.find(s => s.id === sid);
  if (!student) return [];
  const others = [...new Set(roster.map(s => s.name).filter(name => name && name !== student.name))]
    .sort((a, b) => b.length - a.length);
  // A teacher's observation can mention another pupil even when it belongs to the correct student.
  const peers = others.length ? new RegExp(others.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gu') : undefined;
  const redact = (text: string) => peers ? text.replace(peers, '其他同学') : text;
  const rows: Evidence[] = [];
  const memberships = state.classes.filter(cls => cls.students.some(s => s.id === sid));
  const primary = memberships.find(cls => cls.id === state.settings?.hr) || memberships[0];
  const dates = new Set([...Object.keys(state.attendance), ...Object.keys(state.attendanceByClass || {})]);
  for (const date of dates) {
    const sheets = Object.entries(state.attendanceByClass?.[date] || {}).filter(([, marks]) => Object.hasOwn(marks, sid));
    if (!sheets.some(([cid]) => cid === primary?.id) && state.attendance[date]?.[sid] === 'late')
      rows.push({ id: 'att:' + date, date, source: sheets.length && primary?.name ? primary.name + ' · 考勤登记' : '考勤登记', text: '迟到' });
    for (const [cid, marks] of sheets) {
      if (marks[sid] !== 'late') continue;
      const cls = state.classes.find(c => c.id === cid);
      rows.push({ id: 'att:' + date + ':' + cid, date, source: cls?.name ? cls.name + ' · 考勤登记' : '考勤登记', text: '迟到' });
    }
  }
  for (const h of state.hw) {
    if (h.st?.[sid] === 'miss') rows.push({ id: 'hw:' + h.id, date: h.due || h.date,
      source: h.due ? '作业登记 · 截止日' : '作业登记 · 布置日', text: '《' + redact(h.title) + '》登记为未交' });
  }
  for (const r of state.records) {
    if (r.sid !== sid) continue;
    const classroom = r.source === 'classmemo-praise';
    // The praise record's combined text also contains the teacher-only supplement.
    const text = (classroom ? r.reason : r.text)?.trim();
    if (!text || (!classroom && !['其他', '表扬', '提醒', '获奖'].includes(r.type || ''))) continue;
    rows.push({ id: 'record:' + r.id, date: r.date, source: classroom ? '课堂表现' : r.source === 'classmemo-observation' ? '课堂记录 · 已归档观察' : '学生档案 · ' + r.type, text: redact(text) });
  }
  return rows.filter(r => /^\d{4}-\d{2}-\d{2}$/.test(r.date))
    .sort((a,b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}

function startDate(today: string, days: string) {
  if (days === 'all') return '';
  const start = new Date(today + 'T00:00:00Z');
  start.setUTCDate(start.getUTCDate() - Number(days) + 1);
  return start.toISOString().slice(0, 10);
}

function mountPicker(u: Upstream, modal: HTMLElement) {
  const student = modal.querySelector<HTMLSelectElement>('[data-f="student"]')!;
  const detail = modal.querySelector<HTMLTextAreaElement>('textarea[data-f="detail"]')!;
  detail.placeholder = '可补充这次想讨论的情况或下一步做法';
  const reasons = modal.querySelector('[data-f="reason"]');
  const first = Array.from(reasons?.querySelectorAll('button') || []).find(b => b.textContent === '课堂表现' || b.textContent === '表扬进步');
  if (first) {
    first.textContent = '近期表现';
    reasons!.prepend(first);
    for (const button of reasons!.querySelectorAll('button')) button.classList.toggle('on', button === first);
  }
  const section = document.createElement('section');
  section.className = 'cm-parent-evidence';
  section.setAttribute('aria-label','引用已登记的事实');
  section.innerHTML = '<div class="cm-evidence-head"><strong>引用已登记的事实</strong><select class="sel" aria-label="记录时间范围">' +
    '<option value="7">近 7 天</option><option value="30" selected>近 30 天</option><option value="all">全部日期</option></select></div>' +
    '<div class="cm-evidence-list"></div><div class="cm-evidence-foot"><button type="button" class="btn btn-sm btn-light" data-more>显示更多</button>' +
    '<span role="status"></span><button type="button" class="btn btn-sm btn-light" data-copy>复制所选记录</button></div>';
  detail.closest('.field')!.before(section);
  const period = section.querySelector('select')!;
  const list = section.querySelector<HTMLElement>('.cm-evidence-list')!;
  const more = section.querySelector<HTMLButtonElement>('[data-more]')!;
  const copy = section.querySelector<HTMLButtonElement>('[data-copy]')!;
  const count = section.querySelector('[role="status"]')!;
  let selected = new Map<string, string>();
  const drafts = new Map<string, { detail: string; selected: Map<string, string>; period: string; limit: number }>();
  let sid = student.value, limit = 6;
  function available() {
    const today = u.todayStr();
    const since = startDate(today, period.value);
    return parentEvidence(u.S, sid).filter(row => row.date >= since && row.date <= today);
  }
  function foot() {
    count.textContent = selected.size ? '已选 ' + selected.size + ' 条' : '';
    copy.hidden = !selected.size;
  }
  function draw() {
    const rows = available();
    const live = new Map(rows.map(row => [row.id, line(row)]));
    for (const [key, text] of selected) if (live.get(key) !== text) selected.delete(key);
    list.innerHTML = rows.slice(0, limit).map(row => '<label><input type="checkbox" value="' + esc(row.id) + '"' +
      (selected.has(row.id) ? ' checked' : '') + '><span><small>' + esc(row.date + ' · ' + row.source) + '</small><span>' + esc(row.text) + '</span></span></label>').join('') ||
      '<p>这段时间还没有可引用的记录。</p>';
    list.onchange = event => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement) || !live.has(input.value)) return;
      if (input.checked) selected.set(input.value, live.get(input.value)!);
      else selected.delete(input.value);
      foot();
    };
    more.hidden = rows.length <= limit;
    foot();
  }
  function read(expected: string): string[] | null {
    if (student.value !== expected || sid !== expected) return null;
    const rows = available();
    const result = rows.filter(row => selected.get(row.id) === line(row)).map(line);
    if (result.length !== selected.size) {
      draw(); u.UI.toast('所选记录有变动，请重新核对。'); return null;
    }
    return result;
  }
  more.onclick = () => { limit += 12; draw(); };
  period.onchange = () => { limit = 6; draw(); };
  student.addEventListener('change', () => {
    drafts.set(sid, { detail: detail.value, selected, period: period.value, limit });
    sid = student.value;
    const draft = drafts.get(sid);
    detail.value = draft?.detail ?? '';
    selected = draft?.selected ?? new Map();
    period.value = draft?.period ?? '30';
    limit = draft?.limit ?? 6;
    draw();
  });
  copy.onclick = () => {
    const references = read(sid);
    if (references?.length) u.copyText(references.join('\n'));
  };
  draw();
  return read;
}

export function installParentEvidence(u: Upstream) {
  const forms = new WeakMap<HTMLElement, ReturnType<typeof mountPicker>>();
  const templates = ['parent','hr-parent'].map(id => u.tplById(id));
  const originals = templates.map(t => ({build: t.build, desc: t.desc}));
  templates.forEach(t => {
    t.desc = t.id === 'hr-parent'
      ? '结合班主任班各科成绩、考勤与已登记事实，准备家长沟通稿'
      : '按学生选择本学科的已登记事实，准备家长消息或谈话提纲';
    t.build = (v: ParentForm) => {
      const name = u.stuNm(u.stuById(v.student));
      return {
        sid: v.student, title: name + ' · 家长沟通',
        show: '为' + name + '准备' + v.channel + ' · ' + v.reason,
        prompt: '为这位学生的家长拟一份' + v.channel + '，沟通事由为' + v.reason + '。' +
          (v.detail ? '\n老师补充：' + v.detail : '') +
          '\n引用事实时保留日期与出处。只依据老师选中的记录和补充，不推断动机，不编造优点或进步。给出一项家校可以尝试的具体做法。请生成供老师审阅的草稿。',
        ctx: v.references?.length ? ['老师选中的记录：\n' + v.references.join('\n')] : [],
      };
    };
  });
  const open = u.UI.act['ai-tpl'];
  u.UI.act['ai-tpl'] = (el: HTMLElement) => {
    open(el);
    if (!templates.some(t => t.id === el.dataset.tpl)) return;
    const modal = document.querySelector<HTMLElement>('#modalHost .modal');
    if (modal?.querySelector('select[data-f="student"]') && modal.querySelector('textarea[data-f="detail"]')) forms.set(modal, mountPicker(u, modal));
  };
  const read = u.readTplForm;
  u.readTplForm = (template: {id: string}) => {
    const value = read(template);
    if (!value || !templates.includes(template)) return value;
    const modal = document.querySelector<HTMLElement>('#modalHost .modal');
    const refs = modal && forms.get(modal)?.(value.student);
    return refs ? { ...value, references: refs } : null;
  };
  return () => {
    u.UI.act['ai-tpl'] = open; u.readTplForm = read;
    templates.forEach((t,i) => Object.assign(t, originals[i]));
  };
}
