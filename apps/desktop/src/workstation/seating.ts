import { automaticDeskLayout, deskAt, MAX_SEAT_COLUMNS, packDesks, resizeDesks, seatColumns, validDeskSizes, type RoomSeating } from '@classmemo/shared';
import type { Upstream } from './runtime';
import './seating.css';

type Layout = { per: number; rows: number; groups: number; auto: boolean; side: { l: number; r: number }; order: string; deskSizes?: number[] };
type Resolved = Layout & { cols: number; cap: number; added: number; deskIndex?: (col: number) => number };
type Student = { id: string; name: string; no?: string };
type Roster = { id: string; layout: Layout; students: Student[]; seats?: Record<string, string> };
type SeatState = { layout: Layout; positions: Record<string, string> };
type SeatHistoryEntry = { kind: 'classmemo-seating'; before: SeatState; after: SeatState; pins: Record<string, string> };

export function roomSeating(lay?: Resolved): RoomSeating | undefined {
  if (!lay?.groups || !lay.rows) return;
  return { desks: lay.deskSizes ?? Array(lay.groups).fill(lay.per), rows: lay.rows, side: { ...lay.side } };
}

const range = (max: number, min = 1) => Array.from({ length: Math.max(0, max - min + 1) }, (_, i) => min + i);
const option = (v: number | string, selected: number | string, label: string | number) =>
  '<option value="' + v + '"' + (v === selected ? ' selected' : '') + '>' + label + '</option>';
const select = (key: string, name: string, options: string) =>
  '<label class="cm-seat-field"><span>' + name + '</span><select class="sel" aria-label="' + name + '" data-seat-field="' + key + '">' + options + '</select></label>';

function gridCount(roster: Roster, target: Layout, pins = roster.seats) {
  const wings = new Set<string>();
  for (const student of roster.students) {
    const key = pins?.[student.id];
    const match = key && /^([LR])([01])$/.exec(key);
    if (match && Number(match[2]) < target.side[match[1] === 'L' ? 'l' : 'r']) wings.add(key);
  }
  return roster.students.length - wings.size;
}

function renderControls(root: HTMLElement, draft: Layout, u: Upstream, count: number, full: boolean, current?: Roster) {
  const pins = current ? retainedSeats(u, current, draft) : {};
  const layout: Resolved = u.deskLayout(draft, current && draft.deskSizes ? gridCount(current, draft, pins) : count);
  const desks = roomSeating(layout)!.desks;
  const total = seatColumns(desks);
  const detailsOpen = root.querySelector('details')?.open;
  const choices = (max: number, value: number, suffix = '', min = 1) => range(max, min).map(i => option(i, value, i + suffix)).join('');
  const mixed = desks.join(',') !== packDesks(total, draft.per).join(',');
  const per = select('per', '每张桌子', (mixed ? '<option value="mixed" selected disabled>按桌列混排</option>' : '') +
    [1, 2, 3].map(i => option(i, mixed ? 0 : draft.per, ['单人桌', '双人桌', '三人桌'][i - 1])).join(''));
  const columns = select('columns', '每排座位列数', option('auto', draft.auto ? 'auto' : '', '按人数自动') +
    choices(MAX_SEAT_COLUMNS, draft.auto ? 0 : total, ' 列'));
  let html = '<div class="cm-seat-fields">' + columns + per + '</div>';
  if (!draft.auto) {
    html += '<details class="cm-seat-mixed"' + (detailsOpen ? ' open' : '') + '><summary>按桌列混排 · ' +
      desks.join(' + ') + '</summary><div class="cm-seat-desks">' +
      desks.map((size, i) => select('desk-' + i, '第 ' + (i + 1) + ' 桌列', choices(Math.min(3, MAX_SEAT_COLUMNS - total + size), size, ' 人'))).join('') +
      '</div></details>';
  }
  if (full) {
    html += '<div class="cm-seat-fields">' +
      (!draft.auto ? select('rows', '前后排数', choices(Math.max(12, draft.rows), draft.rows, ' 排')) : '') +
      select('order', '入座顺序', option('row', draft.order, '按学号逐排') + option('col', draft.order, '按学号逐桌列')) + '</div>' +
      '<div class="cm-seat-fields">' + select('l', '讲台左侧加座', choices(2, draft.side.l, ' 个', 0)) +
      select('r', '讲台右侧加座', choices(2, draft.side.r, ' 个', 0)) + '</div>';
    const occupied = current ? u.seatAssign({ students: current.students, seats: pins }, layout).m :
      Object.fromEntries((u.seatKeys(layout) as string[]).slice(0, count).map(k => [k, true]));
    html = '<div class="cf-lay"><div class="cf-ctl">' + html + '</div><div class="cf-prev">' +
      preview(layout, occupied, u.viewFlip()) + '<div class="hint">' + layout.rows + ' 排 × ' + total + ' 座 · 学生 ' + count + ' 人</div>' +
      (layout.added ? '<div class="cf-tip">名单超过设定容量，已补足到 ' + layout.rows + ' 排。</div>' : '') +
      (current ? '<div class="hint">改行列会保留仍可用的座位。更改入座顺序会按学号重排。</div>' : '') + '</div></div>';
  } else {
    html += '<div class="hint">每排 ' + total + ' 个座位，分 ' + desks.length + ' 桌列。各班可单独调整。</div>';
  }
  // Keep native select elements alive across preview updates so the workstation can
  // retain keyboard focus and protect a teacher's unsaved layout draft.
  const existing = new Map(Array.from(root.querySelectorAll<HTMLSelectElement>('select[data-seat-field]'), el => [el.dataset.seatField, el]));
  root.innerHTML = html;
  for (const next of root.querySelectorAll<HTMLSelectElement>('select[data-seat-field]')) {
    const previous = existing.get(next.dataset.seatField);
    if (previous) {
      const selectedValue = next.value;
      previous.replaceChildren(...Array.from(next.childNodes)); next.replaceWith(previous);
      previous.value = selectedValue;
    }
  }
  root.onchange = event => {
    const el = event.target as HTMLSelectElement, key = el.dataset.seatField;
    if (!key) return;
    const value = Number(el.value);
    if (key === 'per') {
      draft.per = value;
      if (!draft.auto) draft.deskSizes = packDesks(total, value);
    } else if (key === 'columns') {
      draft.auto = el.value === 'auto';
      if (draft.auto) delete draft.deskSizes;
      else draft.deskSizes = resizeDesks(desks, value, draft.per);
    } else if (key.startsWith('desk-')) {
      draft.deskSizes = [...desks];
      draft.deskSizes[Number(key.slice(5))] = value;
    } else if (key === 'rows') draft.rows = value;
    else if (key === 'order') draft.order = el.value;
    else if (key === 'l' || key === 'r') draft.side[key] = value;
    if (draft.deskSizes) draft.groups = draft.deskSizes.length;
    renderControls(root, draft, u, count, full, current);
    root.querySelector<HTMLElement>('[data-seat-field="' + key + '"]')?.focus();
  };
}

function preview(layout: Resolved, occupied: Record<string, unknown>, flip: boolean) {
  const desks = roomSeating(layout)!.desks;
  const dot = (key: string) => '<i class="' + (occupied[key] ? 'on' : '') + '"></i>';
  const side = (prefix: 'L' | 'R', count: number) => '<span class="mini-side">' + range(count, 1).map(i => dot(prefix + (prefix === 'L' ? count - i : i - 1))).join('') + '</span>';
  let cells = '';
  for (let r = 0; r < layout.rows; r++) {
    let column = 0;
    cells += desks.map(size => Array.from({ length: size }, () => dot(r + '-' + column++)).join('')).join('<span></span>');
  }
  const tracks = desks.map(size => 'repeat(' + size + ', minmax(3px,14px))').join(' minmax(2px,8px) ');
  return '<div class="mini-room' + (flip ? ' flip' : '') + '"><div class="podium-row">' + side('L', layout.side.l) +
    '<div class="podium">讲台</div>' + side('R', layout.side.r) + '</div><div class="mini-class" style="grid-template-columns:' + tracks + '">' + cells + '</div></div>';
}

function retainedSeats(u: Upstream, current: Roster, next: Layout) {
  const previous = u.seatAssign(current, u.clsLayout(current)).of as Record<string, string>;
  if (next.order === u.normLayout(current.layout).order) return previous;
  return Object.fromEntries(Object.entries(previous).filter(([, key]) => /^[LR]/.test(key)));
}

export function installSeating(u: Upstream) {
  if (!u.deskLayout || !u.ART?.layout) return () => {};
  const undo: Array<() => void> = [];
  function hook(target: Upstream, key: string, wrap: (original: (...args: any[]) => any) => (...args: any[]) => any) {
    const original = target[key];
    if (typeof original !== 'function') return;
    target[key] = wrap(original.bind(target));
    undo.push(() => { target[key] = original; });
  }
  let creation: Layout | undefined;
  let welcome: Layout | undefined, freshStart: Layout | undefined;
  let edited: { id: string; pins: Record<string, string> } | undefined;
  let pendingUndo: { id: string; before: SeatState; pins: Record<string, string> } | undefined;
  const stateOf = (c: Roster): SeatState => ({
    layout: u.normLayout(c.layout), positions: u.seatAssign(c, u.clsLayout(c)).of,
  });
  const unchanged = (a: SeatState, b: SeatState) => u.sameGrid(a.layout, b.layout) &&
    Object.keys(a.positions).length === Object.keys(b.positions).length &&
    Object.entries(a.positions).every(([id, place]) => place === b.positions[id]);
  const startUndo = (c: Roster) => {
    pendingUndo = { id: c.id, before: stateOf(c), pins: { ...c.seats } };
  };
  hook(u, 'autoLayout', () => automaticDeskLayout);
  hook(u, 'normLayout', original => (raw: Layout) => {
    const input = creation && raw && Object.keys(raw).length === 1 && 'per' in raw ? creation : raw;
    const base = original(input);
    if (!base.auto && validDeskSizes(input?.deskSizes)) {
      base.deskSizes = [...input.deskSizes]; base.groups = base.deskSizes.length;
      base.rows = Math.min(200, Math.max(1, Math.floor(input.rows) || base.rows));
    }
    return base;
  });
  hook(u, 'deskLayout', original => (raw: Layout, count: number) => {
    const lo: Layout = u.normLayout(raw);
    if (!lo.deskSizes) return original(raw, count);
    const desks = lo.deskSizes, cols = seatColumns(desks);
    const rows = Math.max(lo.rows, Math.ceil(count / cols));
    return { ...lo, rows, cols, cap: rows * cols, added: rows - lo.rows, deskIndex: (column: number) => deskAt(desks, column) };
  });
  hook(u, 'clsLayout', original => (c?: Roster) => c && validDeskSizes(c.layout?.deskSizes)
    ? u.deskLayout(c.layout, gridCount(c, c.layout)) : original(c));
  hook(u, 'sameGrid', original => (a: Layout, b: Layout) => {
    const first: Layout = u.normLayout(a), second: Layout = u.normLayout(b);
    return original(first, second) && (first.deskSizes ?? []).join(',') === (second.deskSizes ?? []).join(',') &&
      first.side.l === second.side.l && first.side.r === second.side.r;
  });
  hook(u, 'seatKeys', original => (layout: Resolved) => {
    if (!layout.deskSizes || layout.order !== 'col') return original(layout);
    const keys: string[] = [];
    let start = 0;
    for (const width of layout.deskSizes) {
      for (let row = 0; row < layout.rows; row++) {
        for (let i = 0; i < width; i++) keys.push(row + '-' + (start + i));
      }
      start += width;
    }
    return keys;
  });
  hook(u.ART, 'layout', original => (rows, pairs, extra, per, side, flip) => {
    const desks = u.Cls?.lay?.deskSizes as number[] | undefined;
    if (!desks) return original(rows, pairs, extra, per, side, flip);
    const L = original(rows, desks.length, extra, seatColumns(desks) / desks.length, side, flip);
    L.seatX = (column: number) => L.gx0 + column * L.DW + deskAt(desks, column) * L.AISLE;
    return L;
  });
  hook(u.ART, 'scene', original => data => {
    const desks = u.Cls?.lay?.deskSizes;
    return original(desks ? { ...data, pairs: seatColumns(desks), per: 1 } : data);
  });
  hook(u, 'layoutText', original => (c: Roster) => {
    if (!validDeskSizes(c.layout?.deskSizes)) return original(c);
    const lay = u.clsLayout(c);
    return lay.rows + ' 排 × ' + lay.cols + ' 座 · 桌列 ' + lay.deskSizes.join(' + ');
  });
  hook(u, 'renderCfLayout', () => () => {
    const box = document.getElementById('cfLayout');
    if (box) renderControls(box, u.CF.lo, u, u.cfCount(), true, u.CF.cid ? u.clsById(u.CF.cid) : undefined);
  });
  hook(u.UI.act, 'cf-save', original => (...args) => {
    const c = u.CF.cid && u.clsById(u.CF.cid);
    // Stage the old effective positions until the vendor accepts the class form and saves it.
    if (c) {
      startUndo(c);
      edited = { id: c.id, pins: retainedSeats(u, c, u.CF.lo) };
    }
    try { return original(...args); } finally { edited = undefined; pendingUndo = undefined; }
  });
  hook(u, 'cfSeats', original => (c: Roster) => edited?.id === c.id ? { ...edited.pins } : original(c));
  hook(u, 'pushSeatUndo', () => startUndo);
  hook(u.UI.act, 'side-step', original => (...args) => {
    const c = u.curCls();
    if (c) startUndo(c);
    try { return original(...args); } finally { pendingUndo = undefined; }
  });
  hook(u.UI.act, 'seat-undo', original => (...args) => {
    const c = u.curCls(), history = u.seatUndo(c);
    const entry = history.at(-1) as SeatHistoryEntry | undefined;
    if (entry?.kind !== 'classmemo-seating') return original(...args);
    if (!unchanged(entry.after, stateOf(c))) {
      history.length = 0;
      u.renderDock();
      u.UI.toast('班级座位已有其他变更，已保留当前座位。');
      return;
    }
    history.pop();
    c.layout = entry.before.layout;
    c.seats = entry.pins;
    u.save(); u.Cls.sel = null; u.Cls.view.fit = true; u.drawScene(); u.renderDock(); u.UI.toast('已恢复之前的桌椅排列和座位');
  });
  hook(u, 'save', original => (...args) => {
    for (const c of (u.S?.classes || []) as Roster[]) {
      if (edited?.id === c.id) c.seats = edited.pins;
      if (!validDeskSizes(c.layout?.deskSizes) && edited?.id !== c.id) continue;
      const lay = u.clsLayout(c);
      c.seats = u.seatAssign(c, lay).of;
      // Keep any extra rows that were opened for a growing roster when pupils later leave.
      if (c.layout.deskSizes && lay.added) c.layout.rows = lay.rows;
    }
    if (pendingUndo) {
      const { id, before, pins } = pendingUndo;
      pendingUndo = undefined;
      const c = u.clsById(id);
      if (c) {
        const after = stateOf(c);
        if (!unchanged(before, after)) {
          const history = u.seatUndo(c) as SeatHistoryEntry[];
          history.push({ kind: 'classmemo-seating', before, pins, after });
          if (history.length > 30) history.shift();
        }
      }
    }
    return original(...args);
  });
  function onboarding(anchor: string) {
    const old = document.querySelector<HTMLElement>(anchor);
    if (!old?.parentElement) return;
    const root = document.createElement('div'); root.className = 'cm-seat-setup';
    const row = old.closest('.row2');
    const draft: Layout = u.normLayout({ per: 2 });
    old.parentElement.remove();
    row?.classList.add('cm-seat-onboarding-row');
    row?.append(root);
    renderControls(root, draft, u, 0, false);
    return draft;
  }
  hook(u, 'showWelcome', original => (...args) => { original(...args); welcome = onboarding('#wPer'); });
  hook(u.UI.act, 'demo-clear', original => (...args) => { original(...args); freshStart = onboarding('#dcPer'); });
  for (const key of ['w-go', 'demo-clear-ok']) hook(u.UI.act, key, original => (...args) => {
    creation = key === 'w-go' ? (u.Welcome.mode === 'blank' ? welcome : undefined) : freshStart;
    try { return original(...args); } finally { creation = undefined; }
  });
  return () => { for (const restore of undo.reverse()) restore(); };
}
