import type { Upstream } from './runtime';
import { analysisTarget } from './assessment-export';
import type { WorkstationRepository } from './repository';

type Part = { name: string; full: number };
type Section = { t: string; score: number; items: { i: number }[] };

// Never let a published paper append columns, rename a test, or replace an
// unrelated subject. A one-column exam accepts the sum of the whole paper.
export function gradingColumns(parts: Part[], sections: Section[]) {
  if (!parts.length || !sections.length) return;
  const same = (a: number, b: number) => a > 0 && Math.abs(a - b) < 1e-6;
  if (
    parts.length === 1 &&
    same(
      parts[0].full,
      sections.reduce((n, s) => n + s.score, 0),
    )
  ) {
    return [{ name: parts[0].name, items: sections.flatMap((s) => s.items) }];
  }
  if (parts.length !== sections.length || new Set(parts.map((p) => p.name)).size !== parts.length) return;
  const result = [];
  for (const part of parts) {
    const section = sections.find((s) => s.t === part.name && same(part.full, s.score));
    if (!section) return;
    result.push({ name: part.name, items: section.items });
  }
  return result;
}

type Mode = 'entry' | 'mark' | 'feedback' | 'analysis';
const labels = { entry: '分数录入', mark: '答卷批改', feedback: '评语与错题', analysis: '考试分析' };
function button(label: string, run: () => void) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.onclick = run;
  return b;
}

export function installExamWorkflow(u: Upstream, repo: WorkstationRepository, flush: () => Promise<void>) {
  const { UI, Sc, An, QM } = u;
  const { scores, qmark, analysis } = UI.pages;
  const renderGrid = Sc.renderGrid,
    renderScores = scores.render,
    renderMarks = qmark.render,
    renderAnalysis = analysis.render;
  const originalImport = UI.act['qm-import-ok'];
  const actions = UI.act;
  const saveKey = actions['qk-save'];
  const publish = actions['qp-pub'];
  let mode: Mode = 'entry';
  let gradingOrigin: string | undefined;
  const columns = (ex: Upstream, p: Upstream) =>
    u.exOwn(ex) ? gradingColumns(ex.parts, u.paperSecs(p)) : undefined;
  const available = (ex: Upstream, p: Upstream) =>
    p.items.length &&
    columns(ex, p) &&
    (!u.examById(p.pub.exam) || p.pub.exam === ex.id) &&
    (!u.paperById(ex.paper) || ex.paper === p.id) &&
    !u.S.exams.some((other: Upstream) => other.id !== ex.id && other.paper === p.id);

  function navigate(ex: Upstream, cid: string, next: Mode) {
    if (QM.run || QM.reading) return UI.toast('请等答卷处理完成，或先停止批改。');
    Sc.exam = ex.id;
    Sc.cid = cid;
    mode = next === 'analysis' ? 'entry' : next;
    const paper = next === 'mark' && ex.paper && u.paperById(ex.paper);
    if (paper && paper.pub.exam === ex.id && paper.cids.includes(cid) && available(ex, paper)) {
      mode = 'entry';
      return openMark(ex, cid, paper);
    }
    if (next === 'analysis') {
      const trigger = document.createElement('button');
      trigger.dataset.exam = ex.id;
      trigger.dataset.cid = cid;
      actions['go-analysis'](trigger);
    } else if (UI.page === 'scores') Sc.renderGrid();
    else UI.go('scores');
  }
  function tabs(ex: Upstream, cid: string, selected: Mode) {
    const row = document.createElement('nav');
    row.className = 'cm-sections cm-exam-tabs';
    row.setAttribute('aria-label', ex.name + ' · ' + u.clsById(cid).name);
    for (const key of Object.keys(labels) as Mode[]) {
      const b = button(labels[key], () => {
        if (key !== selected) navigate(ex, cid, key);
      });
      b.dataset.examTab = key;
      if (key === selected) {
        b.className = 'on';
        b.setAttribute('aria-current', 'page');
      }
      row.append(b);
    }
    if (selected === 'analysis' && !An.exam) return row;
    const range = button('考试科目与范围', () => {
      Sc.exam = ex.id;
      Sc.cid = cid;
      actions['cm-exam-range']();
    });
    range.className = 'cm-exam-range';
    row.append(range);
    return row;
  }
  function openMark(ex: Upstream, cid: string, p: Upstream) {
    if (!available(ex, p) || !ex.cids.includes(cid)) return UI.toast('考试与试卷不匹配，请重新选择。');
    if (QM.run || QM.reading || ((QM.pid !== p.id || QM.cid !== cid) && (QM.imgs.length || QM.unk.length))) {
      return UI.toast('另一场批改还有答卷待处理，请先到「题库与资源 → 批改」核对或清空照片。', 6000);
    }
    if (ex.paper !== p.id || p.pub.exam !== ex.id || !p.cids.includes(cid)) {
      ex.paper = p.id;
      p.pub.exam = ex.id;
      if (!p.cids.includes(cid)) p.cids.push(cid);
      u.save(true);
    }
    QM.pid = p.id;
    QM.cid = cid;
    mode = 'entry';
    gradingOrigin = ex.id;
    // Let the native page own paste, image upload and long-running grading.
    UI.go('qmark');
  }
  function choosePaper(grid: HTMLElement, ex: Upstream, cid: string) {
    const p = ex.paper && u.paperById(ex.paper);
    const panel = document.createElement('section');
    panel.className = 'panel cm-paper-link';
    const note = document.createElement('p');
    const choices = u.papersSorted().filter((item: Upstream) => available(ex, item));
    note.textContent = !u.exOwn(ex)
      ? '这场考试只登记其他学科成绩，无法用任教学科的试卷批改。'
      : p && !choices.length
        ? '已关联的试卷与考试分值或分项不一致。请先核对考试和原卷，原成绩已保留。'
        : choices.length
          ? '选择本场试卷或答案卡。核对批改结果后，再导入成绩。'
          : '没有匹配的试卷。请选择总分相同、尚未关联其他考试的试卷。分项录入时，各项名称和分值也要一致。';
    panel.append(note);
    if (choices.length) {
      const select = document.createElement('select');
      select.className = 'inp';
      select.setAttribute('aria-label', '本场试卷或答案卡');
      for (const paper of choices)
        select.add(new Option(paper.title + ' · ' + u.paperTotal(paper) + ' 分', paper.id));
      const bind = button(p ? '进入本班批改' : '关联并批改', () =>
        openMark(ex, cid, u.paperById(select.value)),
      );
      bind.className = 'btn btn-sm btn-dark';
      panel.append(select, bind);
    }
    if (u.exOwn(ex) && !p) {
      const create = button('新建答案卡', () => {
        if (QM.run || QM.reading || QM.imgs.length || QM.unk.length) {
          return UI.toast('请先核对正在批改的答卷，或清空照片后再新建答案卡。');
        }
        actions['qm-key-new']();
        const key = u.QK;
        key.title = ex.name;
        key.cids = [cid];
        key.linkExam = { examId: ex.id, cid };
        // Only prefill the part headings and points we actually know.
        // Teachers can expand each segment or import a complete answer key.
        key.segs = ex.parts.map((part: Part, i: number) => ({
          type: u.QT.find((q: Upstream) => q.t === part.name)?.id || 'answer',
          from: i + 1,
          to: i + 1,
          score: part.full,
          ans: '',
          kp: '',
        }));
        u.renderQK();
      });
      create.className = 'btn btn-sm btn-light';
      panel.append(create);
    }
    grid.append(panel);
  }
  actions['qp-pub'] = function (el: HTMLElement) {
    const paper = u.curPaper(false);
    const exam =
      paper && (u.examById(paper.pub.exam) || u.S.exams.find((e: Upstream) => e.paper === paper.id));
    if (!exam || paper.kind === 'hw') return publish(el);
    UI.confirm(
      '试卷已关联考试',
      '这份试卷已用于「' +
        u.esc(exam.name) +
        '」。可在考试与成绩中编辑考试日期和参考班级。如需用于另一场考试，请先复制试卷。',
      '查看考试',
      () => {
        Sc.exam = exam.id;
        mode = 'entry';
        UI.go('scores');
      },
    );
  };
  actions['qk-save'] = function (el: HTMLElement) {
    const link = u.QK?.linkExam;
    if (!link) return saveKey(el);
    const { examId, cid } = link;
    const exam = u.examById(examId);
    if (
      !exam ||
      u.paperById(exam.paper) ||
      !exam.cids.includes(cid) ||
      !u.QK.cids.includes(cid) ||
      u.QK.cids.some((id: string) => !exam.cids.includes(id))
    ) {
      return UI.toast('请保留当前班级，并只选择参加这场考试的班级。');
    }
    if (!columns(exam, { items: u.qkCur().map((q: Upstream) => u.normQ(q)) })) {
      return UI.toast('答案卡分项与考试不一致。请核对满分和各题型分值，已保留当前填写的内容。');
    }
    saveKey(el);
    if (u.QK) return; // Native validation kept the editor open.
    const paper = u.paperById(QM.pid);
    if (paper && available(exam, paper)) openMark(exam, cid, paper);
  };
  scores.render = function (main: HTMLElement, options?: unknown) {
    renderScores.call(this, main, options);
    const heading = main.querySelector('.page > .page-head .page-title');
    if (heading) heading.textContent = '考试与成绩';
    if (main.querySelector('#scGrid')) main.querySelector('.page > .page-head .page-desc')?.remove();
    else main.querySelector('.page > .page-head [data-act=exam-new]')?.remove();
  };
  Sc.renderGrid = function () {
    renderGrid.call(this);
    const grid = document.getElementById('scGrid');
    const ex = u.examById(Sc.exam),
      cid = Sc.cid;
    const head = grid?.querySelector<HTMLElement>(':scope > .page-head');
    if (!grid || !head || !ex?.cids.includes(cid) || !u.clsById(cid)) return;
    head.querySelector('[data-act="go-analysis"]')?.remove();
    const strip = tabs(ex, cid, mode);
    head.after(strip);
    const tools = document.createElement('div');
    tools.className = 'cm-score-tools';
    const classes = grid.querySelector('#scTabs');
    if (mode === 'entry' && classes) tools.append(classes);
    tools.append(...head.querySelectorAll('[data-act="score-import"],[data-act="score-export"]'));
    if (mode === 'entry') {
      strip.after(tools);
      return;
    }
    for (const child of Array.from(grid.children)) {
      if (child !== head && child !== strip && child.id !== 'scTabs') child.remove();
    }
    if (mode === 'mark') return choosePaper(grid, ex, cid);
    // The current score field may have committed on blur. Read the projection
    // only after the desktop save queue has persisted that revision.
    const slot = document.createElement('section');
    slot.className = 'panel cm-feedback-panel';
    slot.textContent = '正在读取本班成绩…';
    grid.append(slot);
    void flush()
      .then(() => {
        if (!slot.isConnected) return;
        const id = repo.entityId('assessment', ex.id),
          classId = repo.entityId('class', cid);
        if (!id || !classId) throw new Error('暂时找不到这场考试或班级。');
        slot.textContent = '';
        slot.dataset.classId = classId;
        slot.dataset.examFeedback = id;
        slot.setAttribute('aria-label', ex.name + ' · 评语与错题');
      })
      .catch((error) => {
        slot.textContent = '成绩暂未保存。' + String(error);
        slot.append(button('重试', () => Sc.renderGrid()));
      });
  };
  qmark.render = function (main: HTMLElement, options?: unknown) {
    renderMarks.call(this, main, options);
    main.querySelector('.page-head [data-page=qpaper]')?.remove();
    const paper = u.paperById(QM.pid),
      ex = paper && u.examById(paper.pub.exam);
    if (ex && ex.paper === paper.id && ex.cids.includes(QM.cid) && u.clsById(QM.cid)) {
      if (gradingOrigin !== ex.id) {
        const entry = button('查看关联考试', () => navigate(ex, QM.cid, 'entry'));
        entry.className = 'btn btn-light';
        entry.title = ex.name;
        main.querySelector('.page-head')?.append(entry);
        return;
      }
      const strip = tabs(ex, QM.cid, 'mark');
      strip.dataset.gradingOrigin = 'exam';
      const title = document.createElement('strong');
      title.textContent = ex.name;
      strip.prepend(title);
      main.querySelector('.qm-layout')?.before(strip);
    }
  };
  analysis.render = function (main: HTMLElement, options?: unknown) {
    renderAnalysis.call(this, main, options);
    const head = main.querySelector('.an-page .page-head');
    if (!head) return;
    head.querySelector('[data-page=scores]')?.remove();
    const title = head.querySelector('.page-title');
    if (title) title.textContent = '考试与成绩';
    const filters = document.createElement('div');
    filters.className = 'cm-analysis-filters';
    filters.append(...main.querySelectorAll('.an-page > .an-scope, .an-page > .an-cls'));
    for (const button of filters.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.classList.contains('on')));
      const detail = button.querySelector('small');
      if (detail) {
        button.title = detail.textContent || '';
        detail.remove();
      }
    }
    if (filters.childElementCount) head.after(filters);
    // The overview can include several exams or classes. Keep a way back
    // into the workflow even when no individual test has been selected.
    const ex = analysisTarget(u) || u.anList(An.scope).at(-1);
    const preferred = An.scope === 'hr' ? u.hrCls()?.id : An.cid;
    const cid = ex && [preferred, Sc.cid, ...ex.cids].find(id => ex.cids.includes(id) && u.clsById(id));
    if (cid) head.after(tabs(ex, cid, 'analysis'));
    // An empty scope already offers an entry button in the native empty state.
  };

  // Existing native import creates or rewrites an exam from a paper. Preserve
  // a linked test's metadata and write only the selected class's finished rows.
  actions['qm-import-ok'] = function (el: HTMLElement) {
    const paper = u.paperById(QM.pid);
    const ex = paper && u.examById(paper.pub.exam);
    if (!QM.imp.ex || !ex) return originalImport(el);
    if (ex.paper !== paper.id) return UI.toast('试卷与考试的关联已变更。未写入成绩，请重新核对。');
    const cls = u.clsById(QM.cid);
    const mark = u.markOf(paper.id, QM.cid);
    const mapping = columns(ex, paper);
    if (!mark || !cls || !ex.cids.includes(cls.id) || !mapping)
      return UI.toast('班级、分项或满分不匹配，已保留原成绩。');
    let count = 0;
    for (const student of cls.students) {
      const row = mark.rows[student.id];
      if (!u.rowDone(paper, row)) continue;
      const target = (ex.scores[student.id] ||= {});
      for (const part of mapping) {
        target[part.name] = u.round1(part.items.reduce((total, item) => total + row.g[item.i], 0));
      }
      count++;
    }
    mark.imp.exam = ex.id;
    mark.imp.at = paper.ut = Date.now();
    if (QM.imp.hw) {
      QM.imp.ex = false;
      originalImport(el);
    } else {
      u.save();
      UI.closeModal();
      UI.go('qmark');
    }
    UI.toast('已将 ' + count + ' 份成绩导入「' + ex.name + '」' + (QM.imp.hw ? '，并登记作业' : ''));
  };
  return {
    leave: (from: string) => {
      if (from === 'qmark') gradingOrigin = undefined;
      if (from === 'scores') mode = 'entry';
    },
    dispose: () => {
      Sc.renderGrid = renderGrid;
      scores.render = renderScores;
      analysis.render = renderAnalysis;
      qmark.render = renderMarks;
      actions['qm-import-ok'] = originalImport;
      actions['qk-save'] = saveKey;
      actions['qp-pub'] = publish;
    },
  };
}
