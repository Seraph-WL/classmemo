import { automaticDeskLayout, deskAt, desksInRow, MAX_SEAT_COLUMNS, mixedSeatKeys, packDesks, resizeDesks, seatColumns, seatOffset, seatingMetrics, validDeskRows, validDeskSizes, type DeskRows, type RoomSeating } from '@classmemo/shared';
import type { Upstream } from './runtime';
import './seating.css';

type Layout = { per: number; rows: number; groups: number; auto: boolean; side: { l: number; r: number }; order: string; deskSizes?: number[]; deskRows?: DeskRows };
type Resolved = Layout & { cols: number; cap: number; added: number; deskIndex?: (col: number, row: number) => number };
type Student = { id: string; name: string; no?: string };
type Roster = { id: string; layout: Layout; students: Student[]; seats?: Record<string, string> };
type SeatState = { layout: Layout; positions: Record<string, string> };
type SeatHistoryEntry = { kind: 'classmemo-seating'; before: SeatState; after: SeatState; pins: Record<string, string> };

export function roomSeating(lay?: Resolved): RoomSeating | undefined {
  if (!lay?.groups || !lay.rows) return;
  return { desks: lay.deskSizes ?? Array(lay.groups).fill(lay.per), rows: lay.rows, side: { ...lay.side }, ...(lay.deskRows && { deskRows: lay.deskRows }) };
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

function renderControls(root: HTMLElement, draft: Layout, u: Upstream, count: number, full: boolean, current?: Roster, row?: number) {
  const pins = current ? retainedSeats(u, current, draft) : {};
  const layout: Resolved = u.deskLayout(draft, current && draft.deskSizes ? gridCount(current, draft, pins) : count);
  const desks = roomSeating(layout)!.desks;
  const total = seatColumns(desks);
  if (row !== undefined && row >= layout.rows) row = undefined;
  const active = row === undefined ? desks : desksInRow(desks, draft.deskRows, row);
  const choices = (max: number, value: number, suffix = '', min = 1) => range(max, min).map(i => option(i, value, i + suffix)).join('');
  const mixed = !!draft.deskRows || desks.join(',') !== packDesks(total, draft.per).join(',');
  const per = select('per', '每张桌子', (mixed ? '<option value="mixed" selected disabled>混合拼桌</option>' : '') +
    [1, 2, 3].map(i => option(i, mixed ? 0 : draft.per, ['统一单人桌', '统一双人桌', '统一三人桌'][i - 1])).join(''));
  const columns = select('columns', '每排座位列数', option('auto', draft.auto ? 'auto' : '', '按人数自动') +
    choices(MAX_SEAT_COLUMNS, draft.auto ? 0 : total, ' 列'));
  let html = '<div class="cm-seat-fields">' + columns + per + '</div>';
  const scope = select('scope', '调整范围', option('default', row === undefined ? 'default' : '', '默认排') +
    range(Math.min(200, layout.rows)).map(i => option(i - 1, row ?? -1, '第 ' + i + ' 排' + (draft.deskRows?.[i - 1] ? ' · 已单独设置' : ''))).join(''));
  const sizes = active.map((size, i) => select('desk-' + i, '第 ' + (i + 1) + ' 桌列',
    choices(Math.min(3, MAX_SEAT_COLUMNS - seatColumns(active) + size), size, ' 人'))).join('');
  const groupCount = select('groups', '桌组列数', choices(active.length + MAX_SEAT_COLUMNS - seatColumns(active), active.length, ' 组'));
  html += '<section class="cm-seat-mixed' + (mixed ? ' is-mixed' : '') + '" aria-label="逐桌拼桌"><div class="cm-seat-mixed-head"><h3>逐桌拼桌</h3><span class="cm-seat-mixed-state">' + (mixed ? '当前：自定义混排' : '当前：沿用上方统一拼桌') + '</span></div><div class="cm-seat-fields">' + scope + groupCount + '</div>' +
    '<div class="cm-seat-desks">' + sizes + '</div>' +
    (row !== undefined && draft.deskRows?.[row] ? '<button type="button" class="btn btn-sm btn-light" data-seat-reset-row>本排沿用默认</button>' : '') +
    '<div class="hint">' + (mixed ? '可把同一排分成单人、双人和三人桌；选择上方「每张桌子」可一键恢复统一排布。' : '修改下方桌组将自动切换为自定义混排；选择具体排可单独调整。') + '</div></section>';
  if (full) {
    html += '<div class="cm-seat-fields">' +
      (!draft.auto ? select('rows', '前后排数', choices(Math.max(12, draft.rows), draft.rows, ' 排')) : '') +
      select('order', '入座顺序', option('row', draft.order, '按学号逐排') + option('col', draft.order, '按学号逐桌列')) + '</div>' +
      '<div class="cm-seat-fields">' + select('l', '讲台左侧加座', choices(2, draft.side.l, ' 个', 0)) +
      select('r', '讲台右侧加座', choices(2, draft.side.r, ' 个', 0)) + '</div>';
    const occupied = current ? u.seatAssign({ students: current.students, seats: pins }, layout).m :
      Object.fromEntries((u.seatKeys(layout) as string[]).slice(0, count).map(k => [k, true]));
    html = '<div class="cf-lay"><div class="cf-ctl">' + html + '</div><div class="cf-prev">' +
      preview(layout, occupied, u.viewFlip(), row) + '<div class="hint">' + layout.rows + ' 排 · ' +
      (layout.cap + draft.side.l + draft.side.r) + ' 座 · 学生 ' + count + ' 人</div>' +
      (layout.added ? '<div class="cf-tip">已按名单补足到 ' + layout.rows + ' 排。</div>' : '') +
      (current ? '<div class="hint">撤掉座位上的学生会补到空位。更改入座顺序会按学号重排。</div>' : '') + '</div></div>';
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
    const manual = () => {
      if (draft.auto) { draft.auto = false; if (full) draft.rows = layout.rows; }
      draft.deskSizes ??= [...desks];
    };
    if (key === 'scope') {
      row = el.value === 'default' ? undefined : value;
    } else if (key === 'per') {
      draft.per = value;
      if (!draft.auto) draft.deskSizes = packDesks(total, value);
      delete draft.deskRows;
    } else if (key === 'columns') {
      if (el.value === 'auto') {
        draft.auto = true; delete draft.deskSizes; delete draft.deskRows;
      } else {
        manual();
        draft.deskSizes = resizeDesks(desks, value, draft.per);
        for (const [r, sizes] of Object.entries(draft.deskRows ?? {})) draft.deskRows![r] = resizeDesks(sizes, value, draft.per);
      }
    } else if (key === 'groups' || key.startsWith('desk-')) {
      manual();
      const next = [...active];
      if (key === 'groups') {
        next.splice(value);
        while (next.length < value) {
          const space = MAX_SEAT_COLUMNS - seatColumns(next) - (value - next.length - 1);
          next.push(Math.min(draft.per, space));
        }
      } else next[Number(key.slice(5))] = value;
      if (row === undefined) draft.deskSizes = next;
      else {
        draft.rows = Math.max(draft.rows, row + 1);
        (draft.deskRows ??= {})[row] = next;
      }
    } else if (key === 'rows') {
      draft.rows = value;
      for (const r of Object.keys(draft.deskRows ?? {})) if (Number(r) >= value) delete draft.deskRows![r];
    } else if (key === 'order') draft.order = el.value;
    else if (key === 'l' || key === 'r') draft.side[key] = value;
    if (draft.deskSizes) draft.groups = draft.deskSizes.length;
    for (const [r, sizes] of Object.entries(draft.deskRows ?? {})) if (sizes.join(',') === draft.deskSizes?.join(',')) delete draft.deskRows![r];
    if (!Object.keys(draft.deskRows ?? {}).length) delete draft.deskRows;
    renderControls(root, draft, u, count, full, current, row);
    root.querySelector<HTMLElement>('[data-seat-field="' + key + '"]')?.focus();
  };
  root.onclick = event => {
    const el = (event.target as Element).closest<HTMLElement>('[data-seat-row], [data-seat-reset-row]');
    if (!el) return;
    if (el.hasAttribute('data-seat-reset-row') && row !== undefined && draft.deskRows) {
      delete draft.deskRows[row];
      if (!Object.keys(draft.deskRows).length) delete draft.deskRows;
    } else if (el.dataset.seatRow !== undefined) row = Number(el.dataset.seatRow);
    renderControls(root, draft, u, count, full, current, row);
    root.querySelector<HTMLSelectElement>('[data-seat-field="desk-0"]')?.focus();
  };
}

function preview(layout: Resolved, occupied: Record<string, unknown>, flip: boolean, selected?: number) {
  const { desks, deskRows } = roomSeating(layout)!;
  const { tracks } = seatingMetrics(desks, deskRows, layout.rows);
  const dot = (key: string) => '<i class="' + (occupied[key] ? 'on' : '') + '"></i>';
  const side = (prefix: 'L' | 'R', count: number) => '<span class="mini-side">' + range(count).map(i => dot(prefix + (prefix === 'L' ? count - i : i - 1))).join('') + '</span>';
  const rows = range(layout.rows, 1).map(i => {
    let column = 0;
    const groups = desksInRow(desks, deskRows, i - 1).map(size => '<span>' + range(size).map(() => dot((i - 1) + '-' + column++)).join('') + '</span>').join('');
    return '<button type="button" class="cm-seat-preview-row" aria-label="调整第 ' + i + ' 排" aria-pressed="' + (selected === i - 1) +
      '" data-seat-row="' + (i - 1) + '" style="grid-template-columns:' + tracks.map(width => width + 'fr').join(' ') + '">' + groups + '</button>';
  }).join('');
  return '<div class="mini-room cm-seat-preview' + (flip ? ' flip' : '') + '"><div class="podium-row">' + side('L', layout.side.l) +
    '<div class="podium">讲台</div>' + side('R', layout.side.r) + '</div><div class="cm-seat-preview-rows">' + rows + '</div></div>';
}

function retainedSeats(u: Upstream, current: Roster, next: Layout) {
  const old = u.clsLayout(current) as Resolved;
  const previous = u.seatAssign(current, old).of as Record<string, string>;
  const target = u.deskLayout(next, gridCount(current, next, previous)) as Resolved;
  const before = roomSeating(old)!, after = roomSeating(target)!;
  const pins: Record<string, string> = {};
  for (const [id, key] of Object.entries(previous)) {
    if (/^[LR]/.test(key)) { pins[id] = key; continue; }
    if (next.order !== old.order) continue;
    const [row, column] = key.split('-').map(Number);
    if (row >= target.rows) continue;
    const a = desksInRow(before.desks, before.deskRows, row), b = desksInRow(after.desks, after.deskRows, row);
    if (a.length !== b.length) {
      if (column < seatColumns(b)) pins[id] = key;
    } else {
      const group = deskAt(a, column), offset = column - seatColumns(a.slice(0, group));
      if (offset < b[group]) pins[id] = row + '-' + (seatColumns(b.slice(0, group)) + offset);
    }
  }
  return pins;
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
      if (validDeskRows(input.deskRows, base.rows) && Object.keys(input.deskRows).length)
        base.deskRows = Object.fromEntries(Object.entries(input.deskRows).sort(([a], [b]) => +a - +b).map(([r, sizes]) => [r, [...sizes]]));
    }
    return base;
  });
  hook(u, 'deskLayout', original => (raw: Layout, count: number) => {
    const lo: Layout = u.normLayout(raw);
    if (!lo.deskSizes) return original(raw, count);
    const desks = lo.deskSizes;
    const { capacity, columns, tracks } = seatingMetrics(desks, lo.deskRows, lo.rows);
    const added = Math.max(0, Math.ceil((count - capacity) / seatColumns(desks)));
    return { ...lo, groups: Math.max(tracks.length, added ? desks.length : 0), rows: lo.rows + added, cols: columns, cap: capacity + added * seatColumns(desks), added,
      deskIndex: (column: number, row: number) => deskAt(desksInRow(desks, lo.deskRows, row), column) };
  });
  hook(u, 'clsLayout', original => (c?: Roster) => c && validDeskSizes(c.layout?.deskSizes)
    ? u.deskLayout(c.layout, gridCount(c, c.layout)) : original(c));
  hook(u, 'sameGrid', original => (a: Layout, b: Layout) => {
    const first: Layout = u.normLayout(a), second: Layout = u.normLayout(b);
    return original(first, second) && (first.deskSizes ?? []).join(',') === (second.deskSizes ?? []).join(',') &&
      JSON.stringify(first.deskRows) === JSON.stringify(second.deskRows) && first.side.l === second.side.l && first.side.r === second.side.r;
  });
  hook(u, 'seatKeys', original => (layout: Resolved) => layout.deskSizes
    ? mixedSeatKeys(layout.deskSizes, layout.deskRows, layout.rows, layout.order) : original(layout));
  hook(u.ART, 'layout', original => (rows, pairs, extra, per, side, flip) => {
    const resolved = u.Cls?.lay as Resolved | undefined;
    if (!resolved?.deskSizes) return original(rows, pairs, extra, per, side, flip);
    const desks = resolved.deskSizes;
    const { tracks } = seatingMetrics(desks, resolved.deskRows, rows);
    const L = original(rows, tracks.length, extra, seatColumns(tracks) / tracks.length, side, flip);
    L.seatX = (column: number, row = 0) => L.gx0 + seatOffset(desksInRow(desks, resolved.deskRows, row), tracks, column, L.DW, L.AISLE);
    return L;
  });
  hook(u.ART, 'scene', original => data => {
    const resolved = u.Cls?.lay as Resolved | undefined;
    if (!resolved?.deskSizes) return original(data);
    const desks = resolved.deskSizes;
    const rowColumns = range(resolved.rows).map(r => seatColumns(desksInRow(desks, resolved.deskRows, r - 1)));
    return original({ ...data, pairs: resolved.cols, per: 1, rowColumns });
  });
  hook(u, 'layoutText', original => (c: Roster) => {
    if (!validDeskSizes(c.layout?.deskSizes)) return original(c);
    const lay = u.clsLayout(c);
    return lay.rows + ' 排 · ' + lay.cap + ' 座 · ' + (lay.deskRows ? '逐桌混排' : lay.deskSizes.join(' + '));
  });
  hook(u, 'renderCfLayout', () => () => {
    const box = document.getElementById('cfLayout');
    if (box) renderControls(box, u.CF.lo, u, u.cfCount(), true, u.CF.cid ? u.clsById(u.CF.cid) : undefined);
  });
  let editor: { draft: Layout; classId: string; before: SeatState } | undefined;
  hook(u, 'renderDock', original => (...args) => {
    const result = original(...args);
    if (u.Cls?.mode === 'seat') {
      const button = document.querySelector<HTMLButtonElement>('#dock [data-act="cls-edit"]');
      if (button) { button.dataset.act = 'cm-seat-layout'; button.textContent = '拼桌与列数'; }
    }
    return result;
  });
  u.UI.act['cm-seat-layout'] = () => {
    const c = u.curCls() as Roster | undefined;
    if (!c) return;
    editor = { draft: u.normLayout(c.layout), classId: c.id, before: stateOf(c) };
    u.UI.modal({ title: '拼桌与列数', wide: true, noFocus: true,
      body: '<div id="cmSeatLayout"></div>',
      foot: '<button class="btn btn-light" data-act="modal-close">取消</button><button class="btn btn-dark" data-act="cm-seat-save">保存座位布局</button>' });
    const root = document.getElementById('cmSeatLayout');
    if (root) renderControls(root, editor.draft, u, c.students.length, true, c);
  };
  u.UI.act['cm-seat-save'] = () => {
    const c = u.curCls() as Roster | undefined;
    if (!c || !editor || c.id !== editor.classId || !unchanged(editor.before, stateOf(c))) {
      u.UI.toast('班级座位已有变更，请重新打开拼桌设置。'); return;
    }
    if (u.sameGrid(c.layout, editor.draft)) { editor = undefined; u.UI.closeModal(); return; }
    const seats = retainedSeats(u, c, editor.draft);
    startUndo(c); c.layout = u.normLayout(editor.draft); c.seats = seats;
    u.save(); editor = undefined; u.UI.closeModal(); u.Cls.sel = null; u.Cls.view.fit = true;
    u.drawScene(); u.renderDock(); u.UI.toast('已保存桌椅排列');
  };
  undo.push(() => { delete u.UI.act['cm-seat-layout']; delete u.UI.act['cm-seat-save']; });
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
