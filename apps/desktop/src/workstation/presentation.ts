import katex from 'katex';
import { roomCorners } from './room-corners';
import { splitMath, characterFigure, characterSvg, desksInRow, seatingMetrics, seatOffset, seatColumns, type ClassroomSnapshot } from '@classmemo/shared';

const svgNS = 'http://www.w3.org/2000/svg';

function element(tag: string, className: string, label?: string) {
  const node = document.createElement(tag);
  node.className = className;
  if (label !== undefined) node.textContent = label;
  return node;
}

function svgElement(tag: string, attributes: Record<string, string | number> = {}) {
  const node = document.createElementNS(svgNS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

type Student = NonNullable<ClassroomSnapshot['students']>[number];
type Seat = { row: number; column: number; side?: 'L' | 'R' };

function seatPositions(students: Student[], layout?: ClassroomSnapshot['seating']) {
  const occupied = new Set<string>();
  let columns = 0;
  const columnsIn = (row: number) => layout ? seatColumns(desksInRow(layout.desks, layout.deskRows, row)) : columns;
  const positions = students.map(({ seat }): Seat | undefined => {
    if (occupied.has(seat)) return;
    const grid = /^(0|[1-9]\d{0,2})-(0|[1-9]\d?)$/.exec(seat);
    if (grid && +grid[1] < (layout?.rows ?? 200) && +grid[2] < (layout ? columnsIn(+grid[1]) : 12)) {
      occupied.add(seat);
      columns = Math.max(columns, +grid[2] + 1);
      return { row: +grid[1], column: +grid[2] };
    }
    const side = /^([LR])([01])$/.exec(seat);
    if (side && (!layout || +side[2] < layout.side[side[1] === 'L' ? 'l' : 'r'])) {
      occupied.add(seat);
      return { side: side[1] as 'L' | 'R', row: 0, column: +side[2] };
    }
  });
  if (layout) columns = seatingMetrics(layout.desks, layout.deskRows, layout.rows).columns;
  else if (!columns) columns = Math.min(8, Math.max(2, Math.ceil(Math.sqrt(students.length))));
  let cursor = 0;
  const seats = positions.map(position => {
    if (position) return position;
    while (cursor % columns >= columnsIn(Math.floor(cursor / columns)) ||
      occupied.has(Math.floor(cursor / columns) + '-' + cursor % columns)) cursor++;
    const row = Math.floor(cursor / columns), column = cursor++ % columns;
    return { row, column } as Seat;
  });
  return { columns, seats };
}

function seatGroup(student: Student | undefined, x: number, y: number, teacherView: boolean, key: string) {
  const group = svgElement('g', { transform: `translate(${x} ${y})`, 'data-seat': key, class: student ? 'occupied-seat' : 'vacant-seat' });
  const desk = '<path d="M-40 15h80l5 9v6h-90v-6z" fill="#f7e7cf" stroke="#a89376" stroke-width="1.6"/><path d="M-38 30v5m76-5v5" stroke="#887766" stroke-width="3"/>';
  if (!student) {
    group.innerHTML = desk;
    const title = svgElement('title'); title.textContent = '空座位'; group.append(title);
    return group;
  }
  const figure = characterFigure({ seed: student.id, view: teacherView ? 'front' : 'back', pose: 'seated' });
  // Only original art and fixed desk geometry enter SVG markup. Names remain text nodes.
  group.innerHTML = '<ellipse cy="32" rx="42" ry="5" fill="#c9bea9" opacity=".4"/>' +
    (teacherView ? '' : desk) + '<g transform="translate(0 -9) scale(.74)">' + figure + '</g>' + (teacherView ? desk : '');
  const plate = svgElement('rect', { x: -40, y: 25, width: 80, height: 21, rx: 4, fill: '#fffaf0', stroke: '#c0b5a0' });
  const name = svgElement('text', { x: 0, y: 40, 'text-anchor': 'middle', 'font-size': 15, 'font-weight': 650, fill: '#30302c' });
  const letters = Array.from(student.name);
  name.textContent = letters.length > 5 ? letters.slice(0, 4).join('') + '…' : student.name;
  const title = svgElement('title');
  title.textContent = student.name;
  group.append(plate, name, title);
  return group;
}

function seating(snapshot: ClassroomSnapshot) {
  const students = snapshot.students ?? [];
  const teacherView = snapshot.view === 'teacher';
  const layout = snapshot.seating;
  const { columns, seats } = seatPositions(students, layout);
  const rows = Math.max(layout?.rows ?? 1, ...seats.filter(s => !s.side).map(s => s.row + 1));
  const tracks = layout ? seatingMetrics(layout.desks, layout.deskRows, rows).tracks : undefined;
  const gridWidth = tracks ? seatColumns(tracks) * 92 + (tracks.length - 1) * 24 : columns * 92 + Math.floor((columns - 1) / 2) * 24;
  const wings = Math.max(layout?.side.l ?? 0, layout?.side.r ?? 0, ...seats.filter(s => s.side).map(s => s.column + 1));
  const width = Math.max(490, gridWidth + 172, wings * 188 + 392);
  const endMargin = 52, pitch = 90, height = endMargin * 2 + rows * pitch;
  const scene = svgElement('svg', { viewBox: `0 0 ${width} ${height}`, class: 'room-plan', role: 'img', 'aria-label': '班级座位图',
    style: `--plan-width:${width}px;--plan-height:${height}px` });
  scene.innerHTML = roomCorners(teacherView ? width - 44 : 44, height * (teacherView ? .7 : .3), height * (teacherView ? .3 : .7));
  const podiumY = teacherView ? height - endMargin : endMargin;
  const podium = svgElement('g', { transform: `translate(${width / 2} ${podiumY})` });
  podium.innerHTML = '<rect x="-84" y="2" width="168" height="32" rx="9" fill="#d6c8b2"/>' +
    '<g transform="translate(0 -18) scale(.52)">' +
    characterFigure({ seed: 'ClassMemo-teacher', role: 'teacher', view: teacherView ? 'back' : 'front' }) + '</g>' +
    '<path d="M-59 10H59l4 5v16H-63V15z" fill="#67675e" stroke="#41433c" stroke-width="2"/><path d="M-62 15H62" stroke="#c5b294" stroke-width="2"/><path d="M-12 22H12" stroke="#f0d5b2" stroke-width="2.5" stroke-linecap="round"/>';
  scene.append(podium);

  function drawSeat(seat: Seat, student?: Student) {
    const offset = layout && tracks && !seat.side
      ? seatOffset(desksInRow(layout.desks, layout.deskRows, seat.row), tracks, seat.column, 92, 24)
      : seat.column * 92 + Math.floor(seat.column / 2) * 24;
    let x = (width - gridWidth) / 2 + offset + 46;
    let y = endMargin + (seat.row + 1) * pitch;
    if (seat.side) {
      x = width / 2 + (seat.side === 'L' ? -1 : 1) * (139 + seat.column * 94);
      y = endMargin;
    }
    const key = seat.side ? seat.side + seat.column : seat.row + '-' + seat.column;
    scene.append(seatGroup(student, teacherView ? width - x : x, teacherView ? height - y : y, teacherView, key));
  }
  seats.forEach((seat, index) => drawSeat(seat, students[index]));
  if (layout) {
    const occupied = new Set(seats.map(s => s.side ? s.side + s.column : s.row + '-' + s.column));
    for (let row = 0; row < rows; row++) for (let column = 0; column < seatColumns(desksInRow(layout.desks, layout.deskRows, row)); column++) {
      if (!occupied.has(row + '-' + column)) drawSeat({ row, column });
    }
    for (const side of ['L', 'R'] as const) for (let column = 0; column < layout.side[side === 'L' ? 'l' : 'r']; column++) {
      if (!occupied.has(side + column)) drawSeat({ row: 0, column, side });
    }
  }
  return scene;
}

const modeLabels = { slide: '教学课件', classroom: '课堂座位', praise: '课堂表扬', birthday: '生日祝福', timer: '课堂计时', blank: '' };

function header(snapshot: ClassroomSnapshot) {
  const top = element('header', 'scene-header');
  const identity = element('div', 'identity');
  identity.append(element('span', 'wordmark', 'ClassMemo'));
  if (snapshot.className) {
    const label = element('span', 'class-label', snapshot.className);
    label.title = snapshot.className;
    identity.append(label);
  }
  const label = snapshot.kind === 'classroom' ? (snapshot.view === 'teacher' ? '老师视角' : '学生视角') : modeLabels[snapshot.kind];
  top.append(identity, element('span', 'mode-label', label));
  return top;
}

function room(snapshot: ClassroomSnapshot) {
  const section = element('section', 'room');
  const board = element('div', 'chalkboard');
  board.append(element('h1', '', snapshot.title || '我们的教室'));
  if (snapshot.message) board.append(element('p', 'board-message', snapshot.message));
  const floor = element('div', 'room-floor');
  const hasSeats = snapshot.students?.length || snapshot.seating;
  if (hasSeats) floor.append(seating(snapshot));
  else floor.append(element('p', 'empty-room', '暂无学生入座'));
  section.append(board, floor);
  if (!hasSeats) return section;
  const tools = element('div', 'room-options');
  const zoom = document.createElement('button');
  zoom.type = 'button';
  zoom.className = 'room-zoom';
  zoom.textContent = '放大座位';
  zoom.setAttribute('aria-pressed', 'false');
  zoom.onclick = () => {
    const expanded = floor.classList.toggle('zoomed');
    zoom.setAttribute('aria-pressed', String(expanded));
    zoom.textContent = expanded ? '查看全班' : '放大座位';
    floor.tabIndex = expanded ? 0 : -1;
    if (!expanded) floor.scrollTo(0, 0);
  };
  const longNames = snapshot.students?.filter(student => Array.from(student.name).length > 5);
  if (longNames?.length) {
    const names = element('details', 'room-names');
    const list = element('ul', '');
    for (const student of longNames) list.append(element('li', '', student.name));
    names.append(element('summary', '', '查看完整姓名'), list);
    tools.append(names);
  }
  tools.append(zoom);
  section.append(tools);
  return section;
}

function card(snapshot: ClassroomSnapshot) {
  const birthday = snapshot.kind === 'birthday';
  const section = element('article', 'card ' + (birthday ? 'birthday' : 'praise'));
  const art = element('div', 'card-art');
  const portrait = element('div', 'portrait');
  portrait.innerHTML = characterSvg({ seed: snapshot.studentSeed || snapshot.studentName || '', view: 'front', pose: 'wave' }, 230);
  const emblem = element('div', 'card-emblem');
  emblem.setAttribute('aria-hidden', 'true');
  emblem.innerHTML = birthday
    ? '<svg viewBox="0 0 64 64"><g stroke="currentColor" fill="none" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M11 48h42M15 47V31q0-5 5-5h24q5 0 5 5v16M15 33q5 7 10 0 6 7 12 0 6 7 12 0M32 25v-8"/><path d="M32 14q-5-2 1-10 5 8-1 10z" fill="#e97b4e" stroke="none"/></g></svg>'
    : '<svg viewBox="0 0 64 64"><g fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"><path d="m23 37-6 17 11-4 5 7 5-20m0 0 7 15 3-7 7 1-9-16"/><path d="m32 8 6 3 7 1 3 7 2 7-4 6-3 6-8 1-7 2-6-5-6-4v-8l-1-6 6-5z" fill="#fff5df"/><path d="m24 25 6 6 10-12" stroke="#d5673c"/></g></svg>';
  art.append(portrait, emblem);
  const copy = element('div', 'card-copy');
  copy.append(element('h1', '', snapshot.title || modeLabels[snapshot.kind]));
  if (snapshot.studentName) copy.append(element('h2', 'recipient', snapshot.studentName));
  if (snapshot.message) copy.append(element('p', 'card-message', snapshot.message));
  if (snapshot.celebrating) art.classList.add('celebrating');
  section.append(art, copy);
  return section;
}

function formatTime(seconds: number) {
  const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60) % 60;
  return (hours ? hours + ':' : '') + String(minutes).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
}

function timer(snapshot: ClassroomSnapshot) {
  const section = element('section', 'timer-board');
  const clock = element('output', 'clock', formatTime(snapshot.secondsRemaining ?? 0));
  clock.setAttribute('role', 'timer');
  section.append(element('h1', '', snapshot.title || '课堂倒计时'), clock);
  if (snapshot.message) section.append(element('p', '', snapshot.message));
  return section;
}

function slidePage(snapshot: ClassroomSnapshot) {
  const page = element('section', 'lesson-slide');
  const format = (tag: string, source: string) => {
    const block = element(tag, '');
    for (const part of splitMath(source)) {
      if (!part.math) { block.append(document.createTextNode(part.text)); continue; }
      const formula = element('span', '');
      katex.render(part.text, formula, { displayMode: part.display, trust: false, throwOnError: false, maxExpand: 1000 });
      block.append(formula);
    }
    return block;
  };
  page.append(format('h1', snapshot.title), format('div', snapshot.message || ''));
  for (const figure of snapshot.figures || []) {
    const image = document.createElement('img'); image.alt = '课堂题图'; image.src = figure; page.append(image);
  }
  return page;
}

const lastPresentation = new WeakMap<HTMLElement, ClassroomSnapshot>();

function sameContent(a: ClassroomSnapshot, b: ClassroomSnapshot) {
  if (a.kind !== b.kind || a.view !== b.view || a.title !== b.title || a.className !== b.className || a.message !== b.message) return false;
  if (a.kind === 'classroom') return JSON.stringify(a.seating) === JSON.stringify(b.seating) &&
    a.students?.length === b.students?.length && (a.students ?? []).every((student, i) => {
      const next = b.students![i];
      return student.id === next.id && student.name === next.name && student.seat === next.seat;
    });
  if (a.kind === 'slide') return a.figures?.length === b.figures?.length && (a.figures ?? []).every((figure, i) => figure === b.figures![i]);
  return a.studentName === b.studentName && a.studentSeed === b.studentSeed && a.celebrating === b.celebrating;
}

export function renderPresentation(root: HTMLElement, snapshot: ClassroomSnapshot) {
  const previous = lastPresentation.get(root);
  lastPresentation.set(root, snapshot);
  if (previous && sameContent(previous, snapshot)) {
    if (snapshot.kind === 'timer' && previous.secondsRemaining !== snapshot.secondsRemaining)
      root.querySelector('.clock')!.textContent = formatTime(snapshot.secondsRemaining ?? 0);
    return;
  }
  root.dataset.mode = snapshot.kind;
  if (snapshot.kind === 'blank') { root.replaceChildren(); return; }
  const content = snapshot.kind === 'slide' ? slidePage(snapshot) : snapshot.kind === 'classroom' ? room(snapshot) : snapshot.kind === 'timer' ? timer(snapshot) : card(snapshot);
  root.replaceChildren(header(snapshot), content);
}
