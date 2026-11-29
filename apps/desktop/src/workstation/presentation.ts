import katex from 'katex';
import { splitMath, characterFigure, characterSvg, type ClassroomSnapshot } from '@classmemo/shared';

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

function seatPositions(students: Student[]) {
  const occupied = new Set<string>();
  let columns = 0;
  const positions = students.map(({ seat }): Seat | undefined => {
    if (occupied.has(seat)) return;
    const grid = /^(0|[1-9]\d{0,2})-(0|[1-9]\d?)$/.exec(seat);
    if (grid && +grid[1] < 200 && +grid[2] < 12) {
      occupied.add(seat);
      columns = Math.max(columns, +grid[2] + 1);
      return { row: +grid[1], column: +grid[2] };
    }
    const side = /^([LR])([01])$/.exec(seat);
    if (side) {
      occupied.add(seat);
      return { side: side[1] as 'L' | 'R', row: 0, column: +side[2] };
    }
  });
  if (!columns) columns = Math.min(8, Math.max(2, Math.ceil(Math.sqrt(students.length))));
  let cursor = 0;
  const seats = positions.map(position => {
    if (position) return position;
    while (occupied.has(Math.floor(cursor / columns) + '-' + cursor % columns)) cursor++;
    const row = Math.floor(cursor / columns), column = cursor++ % columns;
    return { row, column } as Seat;
  });
  return { columns, seats };
}

function seatGroup(student: Student, x: number, y: number, teacherView: boolean) {
  const group = svgElement('g', { transform: `translate(${x} ${y})` });
  const figure = characterFigure({ seed: student.id, view: teacherView ? 'front' : 'back', pose: 'seated' });
  const desk = '<path d="M-40 15h80l5 9v6h-90v-6z" fill="#f7e7cf" stroke="#a89376" stroke-width="1.6"/><path d="M-38 30v5m76-5v5" stroke="#887766" stroke-width="3"/>';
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
  const { columns, seats } = seatPositions(students);
  const rows = Math.max(1, ...seats.filter(s => !s.side).map(s => s.row + 1));
  const groupGap = (column: number) => Math.floor(column / 2) * 18;
  const gridWidth = columns * 92 + groupGap(columns - 1);
  const wings = Math.max(0, ...seats.filter(s => s.side).map(s => s.column + 1));
  const width = Math.max(490, gridWidth + 60, wings * 188 + 220);
  const endMargin = 52, pitch = 90, height = endMargin * 2 + rows * pitch;
  const scene = svgElement('svg', { viewBox: `0 0 ${width} ${height}`, class: 'room-plan', role: 'img', 'aria-label': '班级座位图' });
  const podiumY = teacherView ? height - endMargin : endMargin;
  const podium = svgElement('g', { transform: `translate(${width / 2} ${podiumY})` });
  podium.innerHTML = '<rect x="-84" y="2" width="168" height="32" rx="9" fill="#d6c8b2"/>' +
    '<g transform="translate(0 -18) scale(.52)">' +
    characterFigure({ seed: 'ClassMemo-teacher', role: 'teacher', view: teacherView ? 'back' : 'front' }) + '</g>' +
    '<path d="M-59 10H59l4 5v16H-63V15z" fill="#67675e" stroke="#41433c" stroke-width="2"/><path d="M-62 15H62" stroke="#c5b294" stroke-width="2"/><path d="M-12 22H12" stroke="#f0d5b2" stroke-width="2.5" stroke-linecap="round"/>';
  scene.append(podium);

  for (const [i, seat] of seats.entries()) {
    let x = (width - gridWidth) / 2 + seat.column * 92 + groupGap(seat.column) + 46;
    let y = endMargin + (seat.row + 1) * pitch;
    if (seat.side) {
      x = width / 2 + (seat.side === 'L' ? -1 : 1) * (139 + seat.column * 94);
      y = endMargin;
    }
    scene.append(seatGroup(students[i], teacherView ? width - x : x, teacherView ? height - y : y, teacherView));
  }
  return scene;
}

const modeLabels = { slide: '教学课件', classroom: '课堂座位', praise: '课堂表扬', birthday: '生日祝福', timer: '课堂计时', blank: '' };

function header(snapshot: ClassroomSnapshot) {
  const top = element('header', 'scene-header');
  const identity = element('div', 'identity');
  identity.append(element('span', 'wordmark', 'ClassMemo'));
  if (snapshot.className) identity.append(element('span', 'class-label', snapshot.className));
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
  if (snapshot.students?.length) floor.append(seating(snapshot));
  else floor.append(element('p', 'empty-room', '暂无学生入座'));
  section.append(board, floor);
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

function timer(snapshot: ClassroomSnapshot) {
  const seconds = snapshot.secondsRemaining ?? 0;
  const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60) % 60;
  const time = (hours ? hours + ':' : '') + String(minutes).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
  const section = element('section', 'timer-board');
  const clock = element('output', 'clock', time);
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

export function renderPresentation(root: HTMLElement, snapshot: ClassroomSnapshot) {
  root.dataset.mode = snapshot.kind;
  if (snapshot.kind === 'blank') { root.replaceChildren(); return; }
  const content = snapshot.kind === 'slide' ? slidePage(snapshot) : snapshot.kind === 'classroom' ? room(snapshot) : snapshot.kind === 'timer' ? timer(snapshot) : card(snapshot);
  root.replaceChildren(header(snapshot), content);
}
