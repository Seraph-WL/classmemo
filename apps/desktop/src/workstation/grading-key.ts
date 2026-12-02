import type { Upstream } from './runtime';

function sameQuestion(left: Upstream, right: Upstream) {
  return !!left.id && left.id === right.id && left.qid === right.qid &&
    left.type === right.type && left.stem === right.stem && left.img === right.img &&
    JSON.stringify(left.opts) === JSON.stringify(right.opts);
}

function sameRubric(left: Upstream, right: Upstream) {
  return left.score === right.score && left.ans === right.ans && left.ana === right.ana;
}

// A paper can use one bank question more than once. Match the local item ID
// only when it identifies a unique occurrence on both versions.
function uniquePositions(items: Upstream[]) {
  const indices = new Map<string, number>();
  items.forEach((q, i) => { if (q.id) indices.set(q.id, indices.has(q.id) ? -1 : i); });
  return indices;
}

function copyMarks(u: Upstream, original: Upstream, revised: Upstream, marks: Upstream[]) {
  const before = uniquePositions(original.items), after = uniquePositions(revised.items);
  const matches = (revised.items as Upstream[]).map(q => {
    const index = before.get(q.id);
    if (index === undefined || index < 0 || after.get(q.id) === -1 || !sameQuestion(original.items[index], q)) return null;
    return { index, graded: sameRubric(original.items[index], q) };
  });
  for (const mark of marks) {
    if (!revised.cids.includes(mark.cid)) continue;
    for (const [sid, old] of Object.entries<Upstream>(mark.rows)) {
      const a = matches.map(match => match ? old.a[match.index] ?? '' : '');
      const g = matches.map(match => match?.graded ? old.g[match.index] ?? null : null);
      if (a.some(Boolean) || g.some(v => typeof v === 'number')) {
        u.ensureMark(revised.id, mark.cid).rows[sid] = { a, g, src: old.src, at: old.at };
      }
    }
  }
}

function requestCopy(u: Upstream) {
  const foot = document.getElementById('qkFoot');
  if (!foot) return;
  const notice = document.createElement('span');
  notice.textContent = '原卡和历史成绩将保留。新版带入相同题目的作答和分数，评分标准改过的题需重新给分。';
  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'btn btn-light';
  edit.textContent = '继续编辑';
  edit.onclick = () => { u.qkKeep(); u.renderQK(); document.getElementById('qkTitle')?.focus(); };
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'btn btn-dark';
  copy.dataset.act = 'qk-save';
  copy.dataset.cmKeyCopy = u.QK.edit;
  copy.textContent = '另存新版';
  foot.replaceChildren(notice, edit, copy);
  copy.focus();
}

function revisedTitle(original: string, papers: Upstream[]) {
  const base = original.replace(/（新版(?: \d+)?）$/, '');
  const titles = new Set(papers.map(p => p.title));
  let title = base + '（新版）';
  for (let n = 2; titles.has(title); n++) title = base + '（新版 ' + n + '）';
  return title;
}

function saveEditedKey(u: Upstream, paper: Upstream, title: string, items: Upstream[], cids: string[], button?: HTMLElement) {
  const marks = u.S.marks.filter((m: Upstream) => m.pid === paper.id && Object.keys(m.rows).length);
  const changed = items.length !== paper.items.length || items.some((q, i) =>
    !sameQuestion(paper.items[i], q) || !sameRubric(paper.items[i], q));
  const removedClass = paper.cids.some((cid: string) => !cids.includes(cid));
  if ((changed || removedClass) && (u.QM.run || u.QM.reading || u.QM.unk.length)) {
    u.UI.toast('请先完成当前批改和待对应答卷，再修改答案卡。');
    return null;
  }
  const published = paper.pub?.exam || Object.keys(paper.pub?.hw || {}).length ||
    u.S.exams.some((exam: Upstream) => exam.paper === paper.id);
  if ((changed || removedClass) && (marks.length || published)) {
    if (button?.dataset.cmKeyCopy !== paper.id) { requestCopy(u); return null; }
    const revised = u.normPaper({ title: title === paper.title ? revisedTitle(title, u.S.papers) : title,
      key: true, kind: paper.kind, sub: paper.sub, note: paper.note, date: paper.date, cids: cids.slice(), items });
    u.S.papers.push(revised);
    copyMarks(u, paper, revised, marks);
    u.QM.imgs = [];
    return revised;
  }
  paper.title = title;
  paper.cids = cids.slice();
  paper.items = items;
  if (changed) u.sortItems(paper);
  return paper;
}

type StudentIdentity = { id: string; name: string; no?: string };

export function matchGradingStudent<T extends StudentIdentity>(cls: { students: T[] } | null, no: unknown, name: unknown) {
  const clean = (value: unknown) => String(value ?? '').trim().replace(/^[?？]+$/, '');
  const number = clean(no), fullName = clean(name);
  if (!cls || (!number && !fullName)) return null;
  const matches = cls.students.filter(student =>
    (!number || number === clean(student.no)) && (!fullName || fullName === clean(student.name)));
  return matches.length === 1 ? matches[0] : null;
}

function changeAnswerOwner(u: Upstream, select: HTMLSelectElement) {
  const {pid,cid} = u.QM, from = u.QMR?.sid, to = select.value;
  const paper = u.paperById(pid), mark = u.markOf(pid,cid);
  const student = (sid: string) => u.clsById(cid)?.students.find((pupil: StudentIdentity) => pupil.id === sid);
  select.value = from || '';
  if (!from || from === to || !paper || !mark || !student(from) || !student(to)) return;
  const source = mark.rows[from], destination = mark.rows[to];
  if (!source) { u.UI.toast('这位学生还没有可更改归属的答卷'); return; }
  const sameContext = () => u.UI.page === 'qmark' && u.QM.pid === pid && u.QM.cid === cid;
  const apply = () => {
    if (!sameContext()) return;
    if (mark !== u.markOf(pid,cid) || source !== mark.rows[from] || destination !== mark.rows[to] ||
        !student(to) || !student(from)) {
      u.UI.toast('答卷已更新，请重新核对归属'); u.qmReview(from); return;
    }
    mark.rows[to] = source;
    if (destination) mark.rows[from] = destination; else delete mark.rows[from];
    for (const image of u.QM.imgs) {
      if (image.sid !== from && image.sid !== to) continue;
      image.sid = image.sid === from ? to : from;
      image.msg = student(image.sid).name + ' · ' + u.fmtNum(u.rowTotal(paper,mark.rows[image.sid]) || 0) + ' 分';
    }
    mark.ut = Date.now(); u.save(); u.qmReview(to);
    u.UI.toast(destination ? '已交换两人的答卷和分数' : '已更改答卷归属');
  };
  if (!destination) { apply(); return; }
  let confirmed = false;
  u.UI.modal({
    title:'交换两人的答卷？',
    body:'<p data-swap-description></p>',
    foot:'<button class="btn btn-light" data-act="modal-close" autofocus>取消</button><button type="button" class="btn btn-dark" data-swap-confirm>交换答卷</button>',
    mount(host: HTMLElement) {
      host.querySelector('[data-swap-description]')!.textContent = student(to).name + ' 已有答卷。交换后，两人的照片和分数将一起互换。';
      host.querySelector<HTMLButtonElement>('[data-swap-confirm]')!.onclick = () => {
        confirmed = true; u.UI.closeModal(); apply();
      };
    },
    onClose() { if (!confirmed && sameContext()) u.qmReview(from); },
  });
}

export function installGradingKey(u: Upstream) {
  const originalMatch = u.qmMatch, originalChange = u.UI.chg['qmr-who'];
  u.qmMatch = matchGradingStudent;
  u.UI.chg['qmr-who'] = (select: HTMLSelectElement) => changeAnswerOwner(u,select);
  u.UI.cmSaveEditedKey = saveEditedKey.bind(null, u);
  u.UI.cmUnknownSuggestions = (cls: Upstream) => {
    const students = new Set(u.studentsOf(cls.id).map((s: Upstream) => s.id));
    const unknowns = u.QM.unk as Upstream[];
    // Reserve all explicit choices before suggesting students for other pages.
    for (const entry of unknowns) {
      entry.pick = students.has(entry.manualPick) ? entry.manualPick : '';
      if (entry.imgs?.[0]) entry.imgs[0].guess = entry.pick;
    }
    return unknowns.map(entry => {
      if (entry.manualPick !== undefined) return null;
      const suggestion = u.qmGuess(cls, entry);
      entry.pick = suggestion?.s.id || '';
      if (entry.imgs?.[0]) entry.imgs[0].guess = entry.pick;
      return suggestion;
    });
  };
  u.UI.chg['cm-unknown-student'] = (select: HTMLSelectElement) => {
    const entry = u.QM.unk[Number(select.dataset.k)];
    const panel = select.closest('.qm-unk');
    if (!entry || !panel) return;
    entry.manualPick = select.value;
    panel.outerHTML = u.qmUnkHTML(u.clsById(u.QM.cid));
    document.getElementById(select.id)?.focus({ preventScroll: true });
  };
  return () => {
    u.qmMatch = originalMatch; u.UI.chg['qmr-who'] = originalChange;
    delete u.UI.cmSaveEditedKey;
    delete u.UI.cmUnknownSuggestions;
    delete u.UI.chg['cm-unknown-student'];
  };
}
