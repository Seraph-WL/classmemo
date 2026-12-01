// Day numbers represent calendar dates, so stepping across a DST change never shifts the date.
const DAY = 86_400_000;
function dayNumber(year: number, month: number, day = 1) {
  const value = new Date(0);
  value.setUTCFullYear(year, month, day);
  return value.getTime() / DAY;
}
const firstDay = dayNumber(1, 0);
const lastDay = dayNumber(9999, 11, 31);
const fromDay = (day: number) => new Date(day * DAY);
const iso = (day: number) => fromDay(day).toISOString().slice(0, 10);
function parse(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const day = Date.parse(value) / DAY;
  return Number.isFinite(day) && day >= firstDay && day <= lastDay && iso(day) === value ? day : undefined;
}
function today() {
  const d = new Date();
  return dayNumber(d.getFullYear(), d.getMonth(), d.getDate());
}
const bound = (number: number, min: number, max: number) => Math.max(min, Math.min(number, max));
const weekday = (day: number) => (fromDay(day).getUTCDay() + 6) % 7;
const week = ['一', '二', '三', '四', '五', '六', '日'];
const chevron = (path: string) => '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="' + path + '"/></svg>';
const navPrev = chevron('m14 6-6 6 6 6');
const navNext = chevron('m10 6 6 6-6 6');
const navDown = chevron('m7 10 5 5 5-5');
type View = 'days' | 'months' | 'years';
type PickerRoot = Document | ShadowRoot;
let nextId = 0;

export function installDatePicker(root: PickerRoot): () => void {
  const doc = root instanceof Document ? root : root.ownerDocument;
  const win = doc.defaultView!;
  const listeners = new AbortController();
  const panel = doc.createElement('div');
  panel.className = 'cm-date-picker';
  panel.id = 'cm-date-picker-' + ++nextId;
  panel.popover = 'manual';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', '选择日期');
  let field: HTMLInputElement | undefined;
  let cursor = today();
  let view: View = 'days';
  let frame = 0;
  let openListeners: AbortController | undefined;
  let resize: ResizeObserver | undefined;
  let intersection: IntersectionObserver | undefined;
  // Advertise the picker before the first focus/announcement, including fields in
  // dialogs that are mounted later. Only inspect newly inserted subtrees.
  const original = new WeakMap<HTMLInputElement, Record<string, string | null>>();
  function enhance(input: HTMLInputElement) {
    if (original.has(input)) return;
    const attrs = ['aria-haspopup', 'aria-expanded', 'aria-controls', 'aria-keyshortcuts'];
    original.set(input, Object.fromEntries(attrs.map(name => [name, input.getAttribute(name)])));
    input.setAttribute('aria-haspopup', 'dialog');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-keyshortcuts', 'Alt+ArrowDown Space');
  }
  function scan(node: Document | ShadowRoot | Element) {
    if (node instanceof HTMLInputElement && node.type === 'date') enhance(node);
    if (node.childElementCount) node.querySelectorAll<HTMLInputElement>('input[type=date]').forEach(enhance);
  }
  scan(root);
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.target === panel || panel.contains(record.target)) continue;
      record.addedNodes.forEach(node => { if (node instanceof Element) scan(node); });
    }
    if (field) queuePlace();
  });
  observer.observe(root, {childList: true, subtree: true});
  const lower = () => parse(field?.min || '') ?? firstDay;
  const upper = () => parse(field?.max || '') ?? lastDay;
  const clamp = (day: number) => bound(day, lower(), upper());
  function valid(day: number) {
    if (day < lower() || day > upper()) return false;
    const step = Number(field?.step);
    if (!(step > 0) || step === 1) return true;
    const base = parse(field!.min) ?? parse(field!.getAttribute('value') || '') ?? 0;
    const fraction = (day - base) / step;
    return Math.abs(fraction - Math.round(fraction)) < 1e-8;
  }
  function selectable(day: number, direction: number) {
    if (day < lower() || day > upper()) return undefined;
    if (valid(day)) return day;
    // Let the native control snap to a valid day, including fractional steps,
    // instead of searching day-by-day across a potentially very large range.
    const probe = field!.cloneNode() as HTMLInputElement;
    probe.value = iso(day);
    if (direction > 0) probe.stepUp(); else probe.stepDown();
    const result = parse(probe.value);
    return result !== undefined && valid(result) && (result - day) * direction >= 0 ? result : undefined;
  }
  function allowedPeriod(year: number, month = 0, count = 1) {
    return dayNumber(year, month) <= upper() && dayNumber(year, month + count) > lower();
  }
  function jumpMonths(offset: number) {
    const date = fromDay(cursor);
    const year = date.getUTCFullYear(), month = date.getUTCMonth() + offset;
    return clamp(Math.min(dayNumber(year, month, date.getUTCDate()), dayNumber(year, month + 1, 0)));
  }
  function equivalent(input: HTMLInputElement) {
    if (input.isConnected) return input;
    if (input.id) return root.getElementById(input.id) as HTMLInputElement | null;
    // Some workstation handlers replace the input synchronously when a day changes.
    const action = input.dataset.chg;
    if (!action) return null;
    const matches = root.querySelectorAll<HTMLInputElement>('input[type=date][data-chg="' + CSS.escape(action) + '"]');
    return matches.length === 1 ? matches[0] : null;
  }
  function close(restore = false) {
    if (!field) return;
    const origin = field;
    field = undefined;
    openListeners?.abort();
    resize?.disconnect();
    intersection?.disconnect();
    win.cancelAnimationFrame(frame);
    frame = 0;
    origin.removeAttribute('aria-controls');
    origin.setAttribute('aria-expanded', 'false');
    if (panel.matches(':popover-open')) panel.hidePopover();
    panel.remove();
    if (restore) equivalent(origin)?.focus({preventScroll: true});
  }
  function commit(value: string) {
    const input = field;
    if (!input || input.matches(':disabled,[readonly]') || (!value && input.required)) return;
    close();
    if (input.value !== value) {
      // Use the real native setter so React's controlled input tracker sees the same
      // transition as a user edit. The workstation delegates the final change event.
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', {bubbles: true, composed: true}));
      input.dispatchEvent(new Event('change', {bubbles: true, composed: true}));
    }
    equivalent(input)?.focus({preventScroll: true});
  }
  function place() {
    frame = 0;
    if (!field) return;
    if (!field.isConnected || !panel.isConnected || !field.checkVisibility() || field.matches(':disabled,[readonly]')) { close(); return; }
    const box = field.getBoundingClientRect();
    if (box.bottom <= 0 || box.top >= win.innerHeight || box.right <= 0 || box.left >= win.innerWidth) { close(); return; }
    const margin = 8, gap = 5;
    const width = panel.offsetWidth, height = panel.offsetHeight;
    const above = box.top - gap - height;
    const top = box.bottom + gap + height <= win.innerHeight - margin || above < margin && box.top < win.innerHeight - box.bottom
      ? box.bottom + gap : above;
    panel.style.left = bound(box.left, margin, win.innerWidth - width - margin) + 'px';
    panel.style.top = bound(top, margin, win.innerHeight - height - margin) + 'px';
  }
  function queuePlace() {
    if (!frame) frame = win.requestAnimationFrame(place);
  }
  function render(focus?: string) {
    if (!field) return;
    const date = fromDay(cursor), year = date.getUTCFullYear(), month = date.getUTCMonth();
    if (view === 'days' && !valid(cursor)) {
      const available = [selectable(cursor, 1), selectable(cursor, -1)]
        .find(day => day !== undefined && day >= dayNumber(year, month) && day < dayNumber(year, month + 1));
      if (available !== undefined) cursor = available;
    }
    const startYear = year - ((year - 1) % 12);
    let title: string, grid: string, previous: boolean, next: boolean, unit: string;
    const selected = parse(field.value), current = today();
    if (view === 'days') {
      title = year + '年' + (month + 1) + '月';
      unit = '个月';
      previous = allowedPeriod(year, month - 1); next = allowedPeriod(year, month + 1);
      const first = dayNumber(year, month), start = first - weekday(first);
      const headers = week.map(w => '<span class="cm-date-weekday" role="columnheader" aria-label="星期' + w + '">' + w + '</span>').join('');
      let rows = '';
      for (let row = 0; row < 6; row++) {
        let cells = '';
        for (let col = 0; col < 7; col++) {
          const day = start + row * 7 + col, d = fromDay(day), outside = d.getUTCMonth() !== month;
          if (day < firstDay || day > lastDay) { cells += '<span role="gridcell"></span>'; continue; }
          const value = iso(day);
          cells += '<span role="gridcell" aria-selected="' + (selected === day) + '"><button type="button" class="cm-date-day" data-date="' + value +
            '" aria-label="' + d.getUTCFullYear() + '年' + (d.getUTCMonth() + 1) + '月' + d.getUTCDate() + '日 星期' + week[col] +
            '" aria-pressed="' + (selected === day) + '" tabindex="' + (day === cursor ? '0' : '-1') + '"' +
            (day === current ? ' aria-current="date"' : '') + (outside ? ' data-outside="true"' : '') + (valid(day) ? '' : ' disabled') + '>' + d.getUTCDate() + '</button></span>';
        }
        rows += '<div role="row" class="cm-date-week">' + cells + '</div>';
      }
      grid = '<div class="cm-date-grid" role="grid" aria-label="' + title + '"><div role="row" class="cm-date-week cm-date-weekdays">' + headers + '</div>' + rows + '</div>';
    } else {
      const years = view === 'years';
      title = years ? startYear + '–' + Math.min(9999, startYear + 11) : year + '年';
      unit = years ? '组年份' : '年';
      previous = years ? allowedPeriod(startYear - 12, 0, 144) : allowedPeriod(year - 1, 0, 12);
      next = years ? allowedPeriod(startYear + 12, 0, 144) : allowedPeriod(year + 1, 0, 12);
      const items = Array.from({length: 12}, (_, i) => {
        const n = years ? startYear + i : i + 1;
        if (n > 9999) return '';
        const name = years ? 'year' : 'month', active = years ? year === n : month === i;
        return '<button type="button" class="cm-date-' + name + '" data-' + name + '="' + n + '" aria-pressed="' + active + '" tabindex="' + (active ? 0 : -1) +
          '"' + (allowedPeriod(years ? n : year, years ? 0 : i, years ? 12 : 1) ? '' : ' disabled') + '>' + n + (years ? '' : '月') + '</button>';
      }).join('');
      grid = '<div class="cm-date-' + (years ? 'years' : 'months') + '" role="group" aria-label="' + (years ? '选择年份' : '选择月份') + '">' + items + '</div>';
    }
    const heading = view === 'years' ? '<span class="cm-date-heading">' + title + '</span>' :
      '<button type="button" class="cm-date-heading" data-date-action="months" aria-label="' + title + '，' + (view === 'days' ? '选择月份' : '选择年份') + '">' + title + navDown + '</button>';
    const nav = (action: string, label: string, icon: string, enabled: boolean) => '<button type="button" class="cm-date-nav" data-date-action="' + action +
      '" aria-label="' + label + '"' + (enabled ? '' : ' disabled') + '>' + icon + '</button>';
    panel.innerHTML = '<header class="cm-date-head">' + nav('prev', '上一' + unit, navPrev, previous) + heading +
      nav('next', '下一' + unit, navNext, next) + '</header>' + grid + '<footer class="cm-date-footer">' +
      (!field.required && field.value ? '<button type="button" data-date-action="clear">清除</button>' : '') +
      '<button type="button" data-date-action="today"' + (valid(current) ? '' : ' disabled') + '>今天</button></footer>';
    if (focus) {
      const target = panel.querySelector<HTMLButtonElement>(focus + ':not(:disabled)') ||
        panel.querySelector<HTMLButtonElement>('[tabindex="0"]:not(:disabled)') ||
        panel.querySelector<HTMLButtonElement>('button:not(:disabled)');
      target?.focus({preventScroll: true});
    }
    place();
  }
  function turn(direction: number, focus: string) {
    const offset = view === 'days' ? 1 : view === 'months' ? 12 : 144;
    cursor = jumpMonths(offset * direction);
    render(focus);
  }
  function open(input: HTMLInputElement) {
    if (input === field) { close(true); return; }
    close();
    field = input;
    enhance(input);
    view = 'days';
    cursor = clamp(parse(input.value) ?? today());
    input.setAttribute('aria-controls', panel.id);
    input.setAttribute('aria-expanded', 'true');
    const parent = input.closest('dialog, [role="dialog"], [popover]') ?? (root instanceof Document ? root.body : root);
    parent.append(panel);
    panel.showPopover();
    render('[tabindex="0"]');
    openListeners = new AbortController();
    const options = {capture: true, signal: openListeners.signal};
    const outside = (event: Event) => {
      const path = event.composedPath();
      if (!path.includes(panel) && !path.includes(input)) close();
    };
    doc.addEventListener('pointerdown', outside, options);
    doc.addEventListener('focusin', outside, options);
    doc.addEventListener('scroll', queuePlace, options);
    if (root !== doc) root.addEventListener('scroll', queuePlace, options);
    win.addEventListener('resize', queuePlace, options);
    resize = new ResizeObserver(queuePlace);
    resize.observe(input);
    intersection = new IntersectionObserver(([entry]) => { if (!entry.isIntersecting && field === input) close(); });
    intersection.observe(input);
  }
  function source(event: Event) {
    const input = event.composedPath().find(item => item instanceof HTMLInputElement);
    return input instanceof HTMLInputElement && input.type === 'date' && input.getRootNode() === root &&
      !input.matches(':disabled,[readonly]') ? input : undefined;
  }
  const capture = {capture: true, signal: listeners.signal};
  root.addEventListener('click', (event: Event) => {
    const input = source(event);
    if (!input) return;
    event.preventDefault();
    event.stopPropagation();
    open(input);
  }, capture);
  root.addEventListener('keydown', ((event: KeyboardEvent) => {
    const input = source(event);
    if (!input || !(event.key === ' ' || event.altKey && event.key === 'ArrowDown')) return;
    event.preventDefault();
    event.stopPropagation();
    open(input);
  }) as EventListener, capture);
  panel.addEventListener('click', event => {
    event.stopPropagation();
    const btn = (event.target as Element).closest<HTMLButtonElement>('button');
    if (!btn || btn.disabled || !field) return;
    const {date, year, month, dateAction} = btn.dataset;
    if (date && valid(parse(date)!)) { commit(date); return; }
    if (dateAction === 'today' && valid(today())) { commit(iso(today())); return; }
    if (dateAction === 'clear') { commit(''); return; }
    if (dateAction === 'prev' || dateAction === 'next') { turn(dateAction === 'next' ? 1 : -1, '[data-date-action="' + dateAction + '"]'); return; }
    const current = fromDay(cursor);
    if (year) {
      cursor = jumpMonths((Number(year) - current.getUTCFullYear()) * 12);
      view = 'months';
    } else if (month) {
      cursor = jumpMonths(Number(month) - 1 - current.getUTCMonth());
      view = 'days';
    } else if (dateAction === 'months') {
      view = view === 'days' ? 'months' : 'years';
    } else return;
    render('[tabindex="0"]');
  }, {signal: listeners.signal});
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); close(true); return;
    }
    const focused = event.target as HTMLButtonElement;
    if (event.key === 'Tab') {
      const tabs = [...panel.querySelectorAll<HTMLButtonElement>('button:not(:disabled):not([tabindex="-1"])')];
      if (focused === (event.shiftKey ? tabs[0] : tabs.at(-1))) close(true);
      return;
    }
    const data = focused.dataset;
    if (!(data.date || data.year || data.month)) return;
    const horizontal = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    const vertical = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    if (view === 'days') {
      const day = parse(data.date!) ?? cursor;
      if (horizontal || vertical) {
        const stride = horizontal || 7 * vertical;
        cursor = selectable(day + stride, Math.sign(stride)) ?? day;
      } else if (event.key === 'Home' || event.key === 'End') {
        cursor = clamp(day - weekday(day) + (event.key === 'End' ? 6 : 0));
      } else if (event.key === 'PageUp' || event.key === 'PageDown') {
        cursor = jumpMonths((event.key === 'PageUp' ? -1 : 1) * (event.shiftKey ? 12 : 1));
      } else return;
    } else if (horizontal || vertical) {
      const delta = horizontal || vertical * 3;
      cursor = jumpMonths(delta * (view === 'years' ? 12 : 1));
    } else return;
    event.preventDefault();
    event.stopPropagation();
    render('[tabindex="0"]');
  }, {signal: listeners.signal});
  return () => {
    close();
    listeners.abort();
    observer.disconnect();
    root.querySelectorAll<HTMLInputElement>('input[type=date]').forEach(input => {
      for (const [name, value] of Object.entries(original.get(input) || {})) {
        if (value === null) input.removeAttribute(name); else input.setAttribute(name, value);
      }
    });
  };
}
