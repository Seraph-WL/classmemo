import type { Upstream } from './runtime';

type Handler = (...args: any[]) => any;
type Wrap = (target: Upstream | undefined, key: string, make: (prior: Handler) => Handler) => void;

// The upstream importer, OCR and the unmatched-answer panel all share QM.
// Keep that staging area bound to one paper and class until it is released.
export function protectGradingBatch(u: Upstream, wrap: Wrap) {
  const { QM: batch, UI } = u;
  if (!batch) return;
  const busy = () => !!(batch.reading || batch.run);
  const occupied = () => busy() || !!(batch.imgs.length || batch.unk.length);
  const explain = () => UI.toast(batch.reading ? '答卷还在读取，请稍后再切换。'
    : batch.run ? '正在批改，请等批改完成或先停止。'
    : '当前批次还有答卷，请先在「批改」处理待对应答卷并清空照片，再切换试卷或班级。', 5000);

  // Even picking the same class clears both arrays upstream. Re-enter the
  // existing batch without re-running a selection or unmounting an active run.
  for (const key of ['qm-pick', 'qm-add-cls-ok', 'qp-mark', 'hw-mark']) {
    wrap(UI.act, key, prior => (el: HTMLElement) => {
      if (!occupied()) return prior(el);
      if (key === 'qm-add-cls-ok') UI.closePop();
      const homework = key === 'hw-mark' && u.hwById(el.dataset.id);
      const same = key === 'qp-mark' ? u.curPaper(false)?.id === batch.pid
        : key === 'hw-mark' ? homework?.paper === batch.pid && homework.cid === batch.cid
        : el.dataset.c === batch.cid && (key === 'qm-add-cls-ok' || el.dataset.p === batch.pid);
      if (!same) return explain();
      if (UI.page !== 'qmark') UI.go('qmark');
    });
  }
  for (const key of ['qm-key-new', 'qp-new-key', 'qm-key-edit', 'qk-save']) {
    wrap(UI.act, key, prior => (...args) => occupied() ? explain() : prior(...args));
  }
  for (const key of ['qm-clear', 'qm-rm', 'qm-go']) {
    wrap(UI.act, key, prior => (...args) => busy() ? explain() : prior(...args));
  }

  // Direct links pass a paper ID in opts.sec. Upstream also picks a default
  // class when the original paper was removed by another device.
  wrap(UI.pages.qmark, 'render', prior => (main: HTMLElement, opts?: Upstream) => {
    if (!occupied()) return prior(main, opts);
    if (opts?.sec && opts.sec !== batch.pid) explain();
    const paper = u.paperById(batch.pid);
    if (paper?.cids.includes(batch.cid) && u.clsById(batch.cid)) return prior(main, { ...opts, sec: undefined });
    const message = document.createElement('p');
    message.textContent = '当前批次对应的试卷或班级已变更，答卷没有转入其他班级。';
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'btn btn-light';
    clear.textContent = '清空本批答卷并重新选择';
    clear.onclick = () => {
      if (busy()) return explain();
      batch.imgs = [];
      batch.unk = [];
      UI.go('qmark');
    };
    main.replaceChildren(message, clear);
  });

  // qmAddFiles starts an asynchronous read but returns no promise. Immediately
  // after appending its pages it calls qmRefreshPhoto, before any other action
  // can run. Verify ownership here too, including after a background refresh.
  let reading: { pid: string; cid: string } | undefined;
  wrap(u, 'qmAddFiles', prior => files => {
    if (busy()) return explain();
    const { pid, cid } = batch;
    const result = prior(files);
    if (batch.reading) reading = { pid, cid };
    return result;
  });
  wrap(u, 'qmRefreshPhoto', prior => () => {
    if (reading && !batch.reading) {
      const owner = reading;
      reading = undefined;
      if (owner.pid !== batch.pid || owner.cid !== batch.cid) {
        Object.assign(batch, owner);
        if (UI.page === 'qmark') UI.go('qmark');
        UI.toast('答卷已保留在开始读取时的试卷和班级。');
        return;
      }
    }
    return prior();
  });
}
