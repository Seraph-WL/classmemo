import { restoreReadingPosition } from './interaction';
import type { Upstream } from './runtime';

type Pane = { node: HTMLElement; key: string; label: string };
type BoundPane = Pane & { cancel: () => void; remember: () => void };

// Store each selector and each selected document separately, including on partial DOM redraws.
export class PaneScrollMemory {
  private positions = new Map<string, number>();
  private bound: BoundPane[] = [];

  remember() { this.bound.forEach(pane => pane.remember()); }

  bind(panes: Pane[]) {
    for (const old of this.bound) {
      if (!panes.some(p => p.node === old.node && p.key === old.key)) old.cancel();
    }
    this.bound = panes.map(pane => {
      const previous = this.bound.find(p => p.node === pane.node && p.key === pane.key);
      if (previous) return previous;
      const { node, key } = pane;
      node.tabIndex = 0;
      if (node.tagName !== 'NAV' && !node.hasAttribute('role')) node.setAttribute('role', 'region');
      node.setAttribute('aria-label', pane.label);
      const cancelRestore = restoreReadingPosition(node, this.positions.get(key) ?? 0);
      const remember = () => {
        if (!node.isConnected || !node.clientHeight) return;
        if (!this.positions.has(key) && this.positions.size >= 180) this.positions.delete(this.positions.keys().next().value!);
        this.positions.set(key, node.scrollTop);
      };
      node.addEventListener('scroll', remember, { passive:true });
      return { ...pane, remember, cancel() { cancelRestore(); node.removeEventListener('scroll', remember); } };
    });
  }

  dispose() { this.bind([]); this.positions.clear(); }
}

const nativeSplits = {
  homework: ['.hw-layout', '作业列表', '作业详情'],
  scores: ['.score-layout', '考试列表', '成绩录入'],
  qpaper: ['.qp-layout', '选题区', '试卷编辑区'],
  qmark: ['.qm-layout', '批改任务列表', '批改详情'],
  qwrong: ['.qw-stu', '学生错题列表', '学生错题详情'],
  timetable: ['.tt-layout', '课程表', '课程安排详情'],
  settings: ['.set-layout', '设置目录', '设置内容'],
} as const;

function nativeKeys(u: Upstream, page: keyof typeof nativeSplits) {
  const cls = u.S?.settings?.cur;
  switch (page) {
    case 'homework': return [[u.Hw.cid], [u.Hw.sel]];
    case 'scores': return [[], [u.Sc.exam, u.Sc.cid]];
    case 'qpaper': return [[u.QP.f], [u.QP.pid]];
    case 'qmark': return [[], [u.QM.pid, u.QM.cid]];
    case 'qwrong': return [[u.QW.cid, u.QW.pid, u.QW.range], [u.QW.cid, u.QW.pid, u.QW.range, u.QW.sid]];
    case 'timetable': return [[cls, u.TT.view, u.TT.week], [u.TT.view, u.TT.week, u.TT.cell]];
    case 'settings': return [[], [u.SetP.sec]];
  }
}

export function nativeReadingPanes(u: Upstream) {
  const memory = new PaneScrollMemory();
  let active: HTMLElement | null = null;
  const review = new PaneScrollMemory();
  let modalHost: HTMLElement | null = null;
  const reviewChanged = () => {
    const images = modalHost?.querySelector<HTMLElement>('.qmr-imgs');
    const scores = modalHost?.querySelector<HTMLElement>('.qmr-tbl-wrap');
    const key = JSON.stringify([u.QM?.pid, u.QM?.cid, u.QMR?.sid]);
    review.bind(images && scores ? [
      {node:images,key:key+'-images',label:'答卷原图'}, {node:scores,key:key+'-scores',label:'逐题核对分数'},
    ] : []);
  };
  const modalObserver = new MutationObserver(reviewChanged);
  const observe = new MutationObserver(() => refresh());
  const refresh = () => {
    const visiblePage: string = u.UI.page;
    const page = visiblePage as keyof typeof nativeSplits;
    const host = page === 'qmark' ? document.getElementById('modalHost') : null;
    if (host !== modalHost) {
      modalObserver.disconnect(); modalHost = host;
      if (host) modalObserver.observe(host,{childList:true,subtree:true});
      reviewChanged();
    }
    const root = document.querySelector<HTMLElement>('#main > .page');
    const def = nativeSplits[page];
    const split = def && root?.querySelector<HTMLElement>(def[0]);
    if (active !== (split || null)) {
      observe.disconnect(); active = split || null;
      if (active) observe.observe(active, { childList:true, subtree:true });
    }
    if (!split || !root) {
      const rail = document.querySelector<HTMLElement>('#app.with-rail > #rail');
      const panes = rail ? [{node:rail, label:visiblePage === 'class' ? '课堂侧栏' : '工作区侧栏',
        key:JSON.stringify([page,'rail',u.S?.settings?.cur])}] : [];
      memory.bind(panes);
      return;
    }
    root.dataset.cmPaneFrame = '';
    split.dataset.cmSplit = page;
    const [left, right] = Array.from(split.children) as HTMLElement[];
    if (!left || !right) { memory.bind([]); return; }
    const [listContext, detailContext] = nativeKeys(u, page);
    const prefix = [page, u.S?.settings?.cur];
    memory.bind([
      {node:left, key:JSON.stringify([...prefix,'list',...listContext]), label:def[1]},
      {node:right, key:JSON.stringify([...prefix,'detail',...detailContext]), label:def[2]},
    ]);
  };
  return {refresh, remember: () => memory.remember(), dispose() { observe.disconnect(); modalObserver.disconnect(); memory.dispose(); review.dispose(); }};
}

export function embeddedReadingPanes(frame: HTMLElement, page: string, context: string, memory: PaneScrollMemory) {
  if (page !== 'today' && page !== 'courseware') return;
  const refresh = () => {
    const split = frame.querySelector<HTMLElement>(page === 'courseware' ? '.deck-layout' : '.section-grid');
    if (!split) { memory.bind([]); return; }
    split.dataset.cmSplit = page;
    for (let ancestor = split.parentElement; ancestor; ancestor = ancestor.parentElement) {
      ancestor.dataset.cmToolFrame = '';
      if (ancestor === frame) break;
    }
    const [left, right] = Array.from(split.children) as HTMLElement[];
    if (!left || !right) return;
    const slide = split.querySelector('.deck-pages [aria-current="page"]');
    const index = slide?.parentElement ? Array.from(slide.parentElement.children).indexOf(slide) : 0;
    memory.bind([
      {node:left,key:context+'-list',label:page === 'courseware' ? '幻灯片目录' : '教学安排与课堂记录'},
      {node:right,key:context+'-detail-'+index,label:page === 'courseware' ? '当前幻灯片编辑区' : '待办与工作提醒'},
    ]);
  };
  const observer = new MutationObserver(refresh);
  observer.observe(frame, { childList:true, subtree:true, attributes:true, attributeFilter:['aria-current'] });
  refresh();
  return () => { observer.disconnect(); memory.bind([]); delete frame.dataset.cmToolFrame; };
}
