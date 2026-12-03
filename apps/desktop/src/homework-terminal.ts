import {
  applyMarks,
  homeworkLabels,
  markCounts,
  type MarkChange,
  type HomeworkSnapshot,
  type HomeworkReply,
  type MarkRequest,
} from '@classmemo/shared';
import { rosterControls } from './workstation/homework-roster';
import './workstation/homework.css';
import './homework-terminal.css';
import './select.css';

interface Cache {
  snapshot: HomeworkSnapshot;
  pending: MarkRequest[];
  conflicts: string[];
  revoked?: true;
}
interface TerminalAPI {
  initial(): Promise<{ id: string; snapshot: HomeworkSnapshot }>;
  exchange(request: MarkRequest[]): Promise<HomeworkReply | { unavailable?: true; revoked?: true }>;
}
const api = (window as unknown as { homework: TerminalAPI }).homework;
const node = (id: string) => document.getElementById(id)!;
async function run() {
  const initial = await api.initial(),
    key = 'register-v1:' + initial.id;
  const cached = localStorage.getItem(key);
  let state: Cache = cached ? JSON.parse(cached) : { snapshot: initial.snapshot, pending: [], conflicts: [] };
  let exchanging = false,
    revoked = !!state.revoked;
  const revokedStatus = '作业授权已失效，请联系教师。';
  let status = revoked ? revokedStatus : '正在连接教师电脑…';
  let conflictVersion = '';
  let writeError = '';
  function persist(next: Cache) {
    localStorage.setItem(key, JSON.stringify(next));
    state = next;
  }
  function effective() {
    if (revoked) return { students: [], st: {} };
    const st = Object.fromEntries(state.snapshot.students.map((s) => [s.id, s.mark]));
    for (const p of state.pending) if (Object.hasOwn(st, p.id)) st[p.id] = p.after;
    return { students: state.snapshot.students, st };
  }
  function write(changes: MarkChange[]) {
    writeError = '';
    if (revoked) return [];
    const { students, st } = effective();
    const allowed = changes.filter((c) => !state.conflicts.includes(c.id));
    const applied = applyMarks(st, students, allowed);
    if (!applied.length) return [];
    let pending = state.pending.slice();
    for (const change of applied) {
      const student = students.find((s) => s.id === change.id)!;
      const previous = pending.find((p) => p.id === change.id);
      const next = {
        id: change.id,
        before: previous ? previous.before : student.mark,
        version: previous?.version || student.version,
        after: change.after,
      };
      pending = pending.filter((p) => p.id !== change.id);
      // Keep reversals while a prior request is in flight so that an accepted remote write can be undone.
      if (exchanging || next.before !== next.after) pending.push(next);
    }
    try {
      persist({ ...state, pending });
    } catch {
      writeError = '本机空间不足，登记未保存。';
      return [];
    }
    draw();
    void poll();
    return applied;
  }
  const controls = rosterControls(effective, write, (msg) => {
    node('message').textContent = writeError || msg;
    writeError = '';
  });
  controls.root.querySelector<HTMLElement>('.cm-hw-members')!.tabIndex = 0;
  node('roster').append(controls.root);
  const heading = node('title');
  const toggle = node('title-toggle');
  function measureHeading() {
    const limit = 2 * parseFloat(getComputedStyle(heading).lineHeight);
    toggle.hidden = heading.scrollHeight <= limit + 1;
    if (toggle.hidden) heading.classList.remove('expanded');
    const expanded = heading.classList.contains('expanded');
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.textContent = expanded ? '收起作业名称' : '展开作业名称';
  }
  toggle.onclick = () => {
    heading.classList.toggle('expanded');
    measureHeading();
  };
  const headingObserver = new ResizeObserver(measureHeading);
  headingObserver.observe(heading);
  window.addEventListener('pagehide', () => headingObserver.disconnect(), { once: true });
  function draw() {
    if (revoked) {
      heading.textContent = '登记入口已关闭';
      toggle.hidden = true;
      node('class').textContent = '';
      node('counts').textContent = '';
      for (const id of ['roster', 'conflicts']) {
        const section = node(id);
        section.inert = section.hidden = true;
        section.replaceChildren();
      }
      node('sync').dataset.state = 'revoked';
      node('sync').textContent = revokedStatus;
      node('message').textContent = state.pending.length
        ? '有 ' + state.pending.length + ' 人的本机登记尚未收到教师确认，请告知老师。' : '';
      return;
    }
    if (heading.textContent !== state.snapshot.title) {
      heading.textContent = state.snapshot.title;
      measureHeading();
    }
    node('class').textContent = state.snapshot.className + ' · ' + state.snapshot.date;
    const queue = state.pending.length ? state.pending.length + ' 人的登记待传' : '没有待传登记';
    const sync = status + ' · ' + queue;
    if (node('sync').textContent !== sync) node('sync').textContent = sync;
    node('sync').dataset.state = status.startsWith('已连接') ? 'connected' : 'waiting';
    const counts = markCounts(Object.values(effective().st).map((mark) => ({ mark })));
    node('counts').textContent = Object.entries(homeworkLabels)
      .map(([k, v]) => v + ' ' + counts[k as keyof typeof homeworkLabels])
      .concat('未登记 ' + counts.none + ' 人')
      .join('  ·  ');
    controls.render();
    const version = JSON.stringify(state.conflicts.map(id => [
      id, state.pending.find(edit => edit.id === id), state.snapshot.students.find(student => student.id === id),
    ]));
    if (version === conflictVersion) return;
    conflictVersion = version;
    node('conflicts').replaceChildren();
    for (const id of state.conflicts) {
      const p = state.pending.find((e) => e.id === id),
        student = state.snapshot.students.find((s) => s.id === id);
      if (!p) continue;
      const div = document.createElement('div');
      const label = (value: MarkChange['after']) => (value ? homeworkLabels[value] : '未登记');
      div.textContent =
        (student?.name || '已移出班级的学生') +
        ' · 本机 ' +
        label(p.after) +
        ' / 教师端 ' +
        (student ? label(student.mark) : '不在名单');
      for (const keep of student ? [false, true] : [false]) {
        const btn = document.createElement('button');
        btn.textContent = keep ? '提交本机状态' : '采用教师端';
        btn.onclick = () => {
          if (revoked) return;
          const pending = state.pending.filter((e) => e.id !== id);
          if (keep && student) pending.push({ ...p, before: student.mark, version: student.version });
          try {
            persist({ ...state, pending, conflicts: state.conflicts.filter((v) => v !== id) });
          } catch {
            node('message').textContent = '本机空间不足，登记未保存。';
            return;
          }
          draw();
          void poll();
        };
        div.append(btn);
      }
      node('conflicts').append(div);
    }
  }
  async function poll() {
    if (exchanging || revoked) return;
    exchanging = true;
    const sent = state.pending.filter((p) => !state.conflicts.includes(p.id)).slice(0, 1000);
    try {
      const reply = await api.exchange(sent);
      if (!('snapshot' in reply)) {
        if (reply.revoked) {
          revoked = true;
          status = revokedStatus;
          persist({ ...state, revoked: true });
        } else status = '未找到登记入口。当前显示本机名单，请向老师确认连接或领取新入口。';
      } else {
        const pending = state.pending.slice();
        const conflicts = new Set(state.conflicts);
        for (const sentEdit of sent) {
          const idx = pending.findIndex((p) => p.id === sentEdit.id);
          if (idx < 0) continue;
          const remote = reply.snapshot.students.find((s) => s.id === sentEdit.id);
          if (reply.conflicts.includes(sentEdit.id) || !remote || remote.mark !== sentEdit.after) {
            conflicts.add(sentEdit.id);
            continue;
          }
          if (pending[idx].after === sentEdit.after) pending.splice(idx, 1);
          else pending[idx] = { ...pending[idx], before: remote.mark, version: remote.version };
        }
        try {
          persist({ snapshot: reply.snapshot, pending, conflicts: [...conflicts] });
          status = '已连接教师电脑';
        } catch {
          status = '已收到教师回执，但本机存储不可用。请释放空间，将自动重试';
        }
      }
    } catch {
      status = revoked ? revokedStatus : '教师电脑未连接。可用这台电脑上的名单继续登记，连上后自动同步。';
    } finally {
      exchanging = false;
      draw();
    }
  }
  persist(state);
  draw();
  void poll();
  const retry = window.setInterval(() => void poll(), 5000);
  window.addEventListener('pagehide', () => window.clearInterval(retry), { once: true });
}
void run().catch(() => {
  node('sync').textContent = '无法读取本机登记，请检查磁盘空间并重新打开授权文件。';
});
