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

export function installGradingKey(u: Upstream) {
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
    delete u.UI.cmSaveEditedKey;
    delete u.UI.cmUnknownSuggestions;
    delete u.UI.chg['cm-unknown-student'];
  };
}
