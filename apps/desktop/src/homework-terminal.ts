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
    revoked = false;
  let status = '正在连接教师电脑…';
  function persist(next: Cache) {
    localStorage.setItem(key, JSON.stringify(next));
    state = next;
  }
  function effective() {
    const st = Object.fromEntries(state.snapshot.students.map((s) => [s.id, s.mark]));
    for (const p of state.pending) if (Object.hasOwn(st, p.id)) st[p.id] = p.after;
    return { students: state.snapshot.students, st };
  }
  function write(changes: MarkChange[]) {
    if (revoked) return [];
    const { students, st } = effective();
    const allowed = changes.filter((c) => !state.conflicts.includes(c.id));
    const applied = applyMarks(st, students, allowed);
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
      node('message').textContent = '本机空间不足，登记未保存。';
      return [];
    }
    draw();
    void poll();
    return applied;
  }
  const controls = rosterControls(effective, write, (msg) => {
    node('message').textContent = msg;
  });
  node('roster').append(controls.root);
  function draw() {
    node('title').textContent = state.snapshot.title;
    node('class').textContent = state.snapshot.className + ' · ' + state.snapshot.date;
    node('sync').textContent = status + ' · 本机待同步 ' + state.pending.length + ' 人';
    const counts = markCounts(Object.values(effective().st).map((mark) => ({ mark })));
    node('counts').textContent = Object.entries(homeworkLabels)
      .map(([k, v]) => v + ' ' + counts[k as keyof typeof homeworkLabels])
      .concat('未登记 ' + counts.none)
      .join('  ·  ');
    controls.render();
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
          const pending = state.pending.filter((e) => e.id !== id);
          if (keep && student) pending.push({ ...p, before: student.mark, version: student.version });
          persist({ ...state, pending, conflicts: state.conflicts.filter((v) => v !== id) });
          draw();
          void poll();
        };
        div.append(btn);
      }
      node('conflicts').append(div);
    }
    (node('roster') as HTMLElement).inert = revoked;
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
          status = '作业授权已失效，请联系教师。';
        } else status = '未找到授权，请检查网络或向教师重新领取登记入口。';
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
        persist({ snapshot: reply.snapshot, pending, conflicts: [...conflicts] });
        status = '已连接教师电脑 · ' + new Date().toLocaleTimeString('zh-CN');
      }
    } catch {
      status = '离线 · 登记保存在此电脑，将自动重试';
    } finally {
      exchanging = false;
      draw();
    }
  }
  persist(state);
  draw();
  void poll();
  window.setInterval(() => void poll(), 5000);
}
void run().catch(() => {
  node('sync').textContent = '无法读取本机登记，请检查磁盘空间并重新打开授权文件。';
});
