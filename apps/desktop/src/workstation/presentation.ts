import katex from 'katex';
import { mountSlideTools, newScores } from './slide-tools';
import { readAloudPlayer } from './read-aloud-player';
import { publicDutyNames, publicRoomScene } from './public-room';
import swallowUrl from '../../../../assets/brand/tray.svg';
import { formatTimer, timerCaption, timerSeconds, splitMath, characterSvg, samePresentationContent, type ClassroomSnapshot } from '@classmemo/shared';

function element(tag: string, className: string, label?: string) {
  const node = document.createElement(tag);
  node.className = className;
  if (label !== undefined) node.textContent = label;
  return node;
}

const modeLabels = { 'read-aloud': '英语领读', slide: '教学课件', classroom: '课堂座位', praise: '课堂表扬', birthday: '生日祝福', timer: '课堂计时', blank: '' };

function header(snapshot: ClassroomSnapshot) {
  const top = element('header', 'scene-header');
  const brand = element('span', 'wordmark', 'ClassMemo');
  const swallow = document.createElement('img');
  swallow.src = swallowUrl; swallow.alt = '';
  brand.prepend(swallow);
  const mode = snapshot.kind === 'classroom' ? (snapshot.view === 'teacher' ? '老师视角' : '学生视角') : modeLabels[snapshot.kind];
  top.append(brand, element('span', 'mode-label', mode));
  if (snapshot.className) {
    const label = element('span', 'class-label', snapshot.className);
    label.title = snapshot.className;
    top.append(label);
  }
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
  // From the lectern the front board is out of sight. Published notes are
  // still available in the presentation header, in front of the audience.
  if (!hasSeats || snapshot.view === 'teacher') {
    const chalk = snapshot.chalkboard;
    if (chalk) {
      for (const text of [chalk.left, chalk.right, chalk.open ? chalk.screen : '']) {
        if (text) board.append(element('p', 'board-message', text));
      }
    }
  }
  if (snapshot.timer && (!hasSeats || snapshot.view === 'teacher')) {
    const line = element('p', 'projected-timer-line');
    const caption = element('span', '', timerCaption(snapshot.timer)); caption.dataset.timerCaption = '';
    const reading = element('output', '', formatTimer(timerSeconds(snapshot.timer)));
    reading.dataset.timerReading = ''; reading.setAttribute('role', 'timer');
    line.append(caption, reading); board.append(line);
  }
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
      details.id = 'room-duty-list';
      sign.setAttribute('aria-controls', details.id);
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
  portrait.innerHTML = characterSvg({ seed: snapshot.studentSeed || snapshot.studentName || '', view: 'front', pose: 'wave', look: snapshot.studentLook }, 230);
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
  const section = element('section', 'timer-board');
  const clock = element('output', 'clock', formatTimer(snapshot.timer ? timerSeconds(snapshot.timer) : snapshot.secondsRemaining ?? 0));
  clock.setAttribute('role', 'timer');
  section.append(element('h1', '', snapshot.title || '课堂计时'), clock);
  if (snapshot.timer) {
    const caption = element('p', '', timerCaption(snapshot.timer)); caption.dataset.timerCaption = '';
    clock.dataset.timerReading = ''; section.append(caption);
  }
  if (snapshot.message) section.append(element('p', '', snapshot.message));
  return section;
}

function slideText(tag: string, source: string) {
  const block = element(tag, '');
  for (const part of splitMath(source)) {
    if (!part.math) { block.append(document.createTextNode(part.text)); continue; }
    const formula = element('span', '');
    katex.render(part.text, formula, { displayMode: part.display, trust: false, throwOnError: false, maxExpand: 1000 });
    block.append(formula);
  }
  return block;
}

function showSlideAnswer(page: HTMLElement, text?: string) {
  page.querySelector('.revealed-answer')?.remove();
  if (!text) return;
  const answer = element('div', 'revealed-answer');
  answer.append(element('strong', '', '参考答案'), slideText('div', text));
  page.insertBefore(answer, page.querySelector('.slide-ink'));
  answer.scrollIntoView?.({block:'nearest'});
}

function slidePage(snapshot: ClassroomSnapshot) {
  const page = element('section', 'lesson-slide');
  page.append(slideText('h1', snapshot.title), slideText('div', snapshot.message || ''));
  for (const figure of snapshot.figures || []) {
    const image = document.createElement('img'); image.alt = '课堂题图'; image.src = figure; page.append(image);
  }
  if (snapshot.activitySlot) {
    const slot = element('div','projected-activity');
    slot.dataset.activitySlot = snapshot.activitySlot;
    slot.append(element('span','','互动页加载中…'));
    page.append(slot);
  }
  return page;
}

const slideSessions = new WeakMap<HTMLElement, { scores: ReturnType<typeof newScores>; dispose: () => void }>();
const lastPresentation = new WeakMap<HTMLElement, ClassroomSnapshot>();

// Published material can change while someone is reading the student's display.
// Restore only viewing controls for the same class and camera; do not retain old content.
function roomReadingPosition(root: HTMLElement) {
  const options = ['.room-duty', '.room-names:not(.room-duty)'];
  const expanded = options.filter(selector => root.querySelector<HTMLDetailsElement>(selector)?.open);
  const focus = ['.duty-board', '.room-floor', '.room-zoom', ...options.map(s => s + ' > summary')]
    .find(selector => root.querySelector(selector) === root.ownerDocument.activeElement);
  const top = (selector: string) => root.querySelector(selector)?.scrollTop || 0;
  const boardTop = top('.chalkboard'), floorTop = top('.room-floor'), optionsTop = top('.room-options');
  const floorLeft = root.querySelector('.room-floor')?.scrollLeft || 0;
  const zoomed = root.querySelector('.room-floor')?.classList.contains('zoomed');
  return () => {
    if (zoomed) root.querySelector<HTMLButtonElement>('.room-zoom')?.click();
    for (const selector of expanded) {
      const details = root.querySelector<HTMLDetailsElement>(selector);
      if (details) details.open = true;
    }
    const board = root.querySelector('.chalkboard'), floor = root.querySelector('.room-floor');
    if (board && boardTop) board.scrollTop = boardTop;
    if (floor && zoomed) { floor.scrollTop = floorTop; floor.scrollLeft = floorLeft; }
    const options = root.querySelector('.room-options');
    if (options && optionsTop) options.scrollTop = optionsTop;
    if (focus) root.querySelector<HTMLElement>(focus)?.focus({preventScroll:true});
  };
}

export function tickPresentationTimer(root: HTMLElement) {
  const timer = lastPresentation.get(root)?.timer;
  if (!timer) return;
  const time = formatTimer(timerSeconds(timer)), caption = timerCaption(timer);
  for (const node of root.querySelectorAll('[data-timer-reading]')) if (node.textContent !== time) node.textContent = time;
  for (const node of root.querySelectorAll('[data-timer-caption]')) if (node.textContent !== caption) node.textContent = caption;
}

const activeReading = new WeakMap<HTMLElement, () => void>();
export function renderPresentation(root: HTMLElement, snapshot: ClassroomSnapshot) {
  const previous = lastPresentation.get(root);
  lastPresentation.set(root, snapshot);
  if (previous && previous.timer?.mode === snapshot.timer?.mode &&
      samePresentationContent(previous, { ...snapshot, timer: previous.timer })) {
    if (snapshot.timer) tickPresentationTimer(root);
    if (snapshot.kind === 'timer' && previous.secondsRemaining !== snapshot.secondsRemaining)
      root.querySelector('.clock')!.textContent = formatTimer(snapshot.timer ? timerSeconds(snapshot.timer) : snapshot.secondsRemaining ?? 0);
    return;
  }
  // Keep the same canvas, captured pointers and frozen interactive image while
  // revealing an answer. Replacing the page here would interrupt a live stroke.
  if (previous?.kind === 'slide' && snapshot.kind === 'slide' && samePresentationContent(
      { ...previous, revealedAnswer: undefined }, { ...snapshot, revealedAnswer: undefined })) {
    const slide = root.querySelector<HTMLElement>('.lesson-slide');
    if (slide) { showSlideAnswer(slide, snapshot.revealedAnswer); return; }
  }
  const restore = previous?.kind === 'classroom' && snapshot.kind === 'classroom' &&
    previous.className === snapshot.className && previous.view === snapshot.view ? roomReadingPosition(root) : undefined;
  const old = slideSessions.get(root);
  old?.dispose();
  slideSessions.delete(root);
  activeReading.get(root)?.();
  activeReading.delete(root);
  root.dataset.mode = snapshot.kind;
  if (snapshot.kind === 'read-aloud' && snapshot.sentences?.length) {
    const { panel, dispose } = readAloudPlayer(snapshot.title, snapshot.sentences);
    activeReading.set(root, dispose);
    root.replaceChildren(header(snapshot), panel);
    return;
  }
  if (snapshot.kind === 'blank') { root.replaceChildren(); return; }
  const content = snapshot.kind === 'slide' ? slidePage(snapshot) : snapshot.kind === 'classroom' ? room(snapshot) : snapshot.kind === 'timer' ? timer(snapshot) : card(snapshot);
  if (previous && previous.kind !== snapshot.kind && snapshot.kind !== 'classroom') content.classList.add('mode-changed');
  root.replaceChildren(header(snapshot), content);
  if (snapshot.kind === 'slide') {
    const scores = old?.scores || newScores();
    slideSessions.set(root, {scores, dispose:mountSlideTools(root,content,scores)});
    if (snapshot.revealedAnswer) showSlideAnswer(content,snapshot.revealedAnswer);
    else if (root.isConnected) window.scrollTo(0,0);
  }
  restore?.();
}
