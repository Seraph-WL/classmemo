import type { Upstream } from './runtime';
import { installGradingKey } from './grading-key';
import { protectGradingBatch } from './grading-batch';
import './question-bank.css';

type Counts = { n: number; wrong: number };
export function frequency({ n, wrong }: Counts) {
  return n > 0
    ? ((100 * wrong) / n).toLocaleString('zh-CN', { maximumFractionDigits: 1 }) +
        '%（' +
        wrong +
        '/' +
        n +
        '）'
    : '暂无作答';
}
type Item = Counts & { q: Upstream; p: Upstream; i: number };
export function decorateWrongQuestions(u: Upstream, main: HTMLElement) {
  const stats = u.qwStats();
  const explain = (host: Element, item: Item) => {
    if (!item.q.stem) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-xs btn-light';
    button.textContent = 'AI 讲解这道题';
    button.onclick = () => {
      const q = item.q;
      const context = {
        题干: q.stem,
        选项: q.opts,
        参考答案: q.ans,
        原解析: q.ana,
        知识点: q.kp,
        已批作答: item.n,
        判错次数: item.wrong,
      };
      u.startChat({
        title: '逐题讲解',
        show: '讲解「' + String(q.stem).slice(0, 28) + '」',
        ctx: [JSON.stringify(context)],
        prompt:
          '用学生能听懂的语言逐步解释这道题，写出关键依据、容易错的一步和一个自检问题。如果条件、图或参考答案不足，请指出缺少的信息。没有学生作答证据时，不推断某位学生的具体错因。数学公式用 LaTeX。',
      });
    };
    host.append(button);
  };
  for (const entry of main.querySelectorAll<HTMLElement>('[data-act="qw-who"]')) {
    const item = u.qwItem(entry.dataset.k) as Item | null;
    if (!item) continue;
    const side = entry.closest('.qw-side'),
      tools = entry.parentElement;
    const description = side?.querySelector('.qw-err span');
    if (description) {
      const raw = (description.textContent || '').replace(/^错误率/, '失分率').replace(/\s*·\s*错\s*\d+\s*\/\s*\d+\s*人/, '');
      description.replaceChildren(raw);
      const rate = document.createElement('span');
      rate.style.display = 'block';
      rate.style.whiteSpace = 'nowrap';
      rate.textContent = '历史错题率 ' + frequency(item);
      description.append(rate);
      description.setAttribute(
        'title',
        '历史错题率 = 判错次数 / 已批作答次数。客观题未满分算错，主观题低于满分的 60% 算错。',
      );
    }
    if (tools) explain(tools, item);
  }
  const student = stats.stus.find((row: Upstream) => row.sid === u.QW.sid);
  main.querySelectorAll('.qw-wlist .qw-w').forEach((row, i) => {
    const marked = student?.wrong[i];
    const item = marked && u.qwItem(marked.p.id + '#' + marked.i);
    if (item) explain(row, item);
  });
}
export function installAssessmentTools(u: Upstream) {
  const undo: (() => void)[] = [installGradingKey(u)];
  function wrap(
    target: Upstream | undefined,
    name: string,
    make: (fn: (...args: any[]) => any) => (...args: any[]) => any,
  ) {
    if (typeof target?.[name] !== 'function') return;
    const original = target[name];
    target[name] = make(original.bind(target));
    undo.push(() => {
      target[name] = original;
    });
  }
  protectGradingBatch(u, wrap);
  // The upstream selection actions redraw the page inside qbKeep. Restore the
  // expanded answers before it restores scroll, and keep the keyboard on the
  // same selection control when the old DOM is replaced.
  wrap(u, 'qbKeep', prior => (rerender: () => void) => {
    const openIds = Array.from(document.querySelectorAll('.q-list .q-det[open]'), details =>
      details.closest('.q-card')?.querySelector<HTMLInputElement>('[data-chg="qb-sel"]')?.dataset.id);
    const active = document.activeElement as HTMLElement | null;
    const focusId = active?.matches('[data-chg="qb-sel"]') && active.dataset.id;
    const bulkSelection = active?.matches('[data-act="qb-sel-all"], [data-act="qb-sel-none"]');
    return prior(() => {
      rerender();
      for (const id of openIds) {
        if (!id) continue;
        const card = document.querySelector(`.q-list [data-id="${CSS.escape(id)}"]`)?.closest('.q-card');
        const answer = card?.querySelector<HTMLDetailsElement>('.q-det');
        if (answer) answer.open = true;
      }
      if (focusId) document.querySelector<HTMLInputElement>(`[data-chg="qb-sel"][data-id="${CSS.escape(focusId)}"]`)?.focus({preventScroll:true});
      else if (bulkSelection) document.querySelector<HTMLButtonElement>('.q-bulk :is([data-act="qb-sel-all"],[data-act="qb-sel-none"])')?.focus({preventScroll:true});
    });
  });
  wrap(u.UI.pages.qbank, 'render', (prior) => (main: HTMLElement, opts) => {
    prior(main, opts);
    const add = main.querySelector<HTMLButtonElement>('[data-act="qb-sel-paper"]');
    if (add) add.title = add.textContent?.trim() || '';
    const result = new Map<string, Counts>();
    for (const item of u.qStats().items as Item[]) {
      if (!item.q.qid) continue;
      const counts = result.get(item.q.qid) || { wrong: 0, n: 0 };
      counts.wrong += item.wrong;
      counts.n += item.n;
      result.set(item.q.qid, counts);
    }
    for (const edit of main.querySelectorAll<HTMLElement>('[data-act="qb-edit"]')) {
      const counts = result.get(edit.dataset.id || '');
      const meta = edit.closest('.q-card')?.querySelector('.q-meta');
      if (counts && meta) {
        // Avoid duplicating an identical loss rate already shown in the upstream meta line.
        const rate = frequency(counts);
        if (!meta.textContent?.includes('历史错题率')) {
          meta.innerHTML = meta.innerHTML.replace(/\s*·\s*失分率\s*[\d.]+%/, '');
          meta.append(' · 历史错题率 ' + rate);
        }
      }
    }
  });
  wrap(u, 'qmApply', (prior) => (p, m, response, id) => {
    const student = prior(p, m, response, id);
    if (student && m.rows[student.id]) delete m.rows[student.id].rv;
    return student;
  });
  wrap(u.UI.act, 'qm-import', (prior) => (...args) => {
    prior(...args);
    const paper = u.paperById(u.QM.pid),
      cls = u.clsById(u.QM.cid);
    const mark = paper && cls && u.markOf(paper.id, cls.id);
    const pending = cls?.students.filter((s: Upstream) => {
      const row = mark?.rows[s.id];
      return row?.src === 'ai' && !row.rv && u.rowDone(paper, row);
    });
    const submit = document.querySelector('[data-act="qm-import-ok"]');
    if (!pending?.length || !submit?.parentElement) return;
    const notice = document.createElement('span');
    notice.className = 'muted';
    notice.style.marginRight = 'auto';
    notice.style.fontSize = '12.5px';
    notice.textContent = pending.length + ' 份 AI 评分待核对';
    const review = document.createElement('button');
    review.type = 'button';
    review.className = 'btn btn-light';
    review.textContent = '核对答卷';
    review.onclick = () => {
      u.UI.closeModal();
      u.qmReview(pending[0].id);
    };
    submit.parentElement.prepend(notice);
    submit.before(review);
  });
  return () => undo.reverse().forEach((fn) => fn());
}
