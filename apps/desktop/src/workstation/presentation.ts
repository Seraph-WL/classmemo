import katex from 'katex';
import { publicDutyNames, publicRoomScene } from './public-room';
import swallowUrl from '../../../../assets/brand/tray.svg';
import { splitMath, characterSvg, type ClassroomSnapshot } from '@classmemo/shared';

function element(tag: string, className: string, label?: string) {
  const node = document.createElement(tag);
  node.className = className;
  if (label !== undefined) node.textContent = label;
  return node;
}

const modeLabels = { slide: '教学课件', classroom: '课堂座位', praise: '课堂表扬', birthday: '生日祝福', timer: '课堂计时', blank: '' };

function header(snapshot: ClassroomSnapshot) {
  const top = element('header', 'scene-header');
  const identity = element('div', 'identity');
  const brand = element('span', 'wordmark', 'ClassMemo');
  const swallow = document.createElement('img');
  swallow.src = swallowUrl; swallow.alt = '';
  brand.prepend(swallow); identity.append(brand);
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
  if (hasSeats) floor.append(publicRoomScene(snapshot));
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
  if (snapshot.duty) {
    const names = publicDutyNames(snapshot);
    const details = document.createElement('details');
    details.className = 'room-names room-duty';
    const preview = names.slice(0, 2).map(name => {
      const chars = Array.from(name);
      return chars.length > 5 ? chars.slice(0, 4).join('') + '…' : name;
    }).join('、');
    const summary = element('summary', '', '今日值日 · ' + (preview || '未安排') + (names.length > 2 ? ' 等' + names.length + '人' : ''));
    details.append(summary);
    if (names.length) {
      const list = element('ul', '');
      names.forEach((name, i) => list.append(element('li', '', name + (i === 0 ? '（组长）' : ''))));
      details.append(list);
    } else details.append(element('p', '', '今天没有安排值日生。'));
    const sign = floor.querySelector<SVGGElement>('.duty-board');
    if (sign) {
      const show = () => { details.open = true; summary.focus({ preventScroll: true }); };
      sign.addEventListener('click', show);
      sign.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); show(); }
      });
    }
    tools.append(details);
  }
  const longNames = snapshot.students?.filter(student => Array.from(student.name).length > 4);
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
  if (a.kind === 'classroom') return a.scenery?.sideSpace === b.scenery?.sideSpace &&
    a.scenery?.teacherIcon === b.scenery?.teacherIcon && JSON.stringify(a.duty) === JSON.stringify(b.duty) && JSON.stringify(a.seating) === JSON.stringify(b.seating) &&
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
