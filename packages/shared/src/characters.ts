// ClassMemo's ink-drop classroom. The desk renderer positions every figure by the center of its head.
export interface CharacterOptions {
  seed: string;
  role?: 'student' | 'teacher';
  view?: 'front' | 'back';
  pose?: 'seated' | 'standing' | 'wave';
  accent?: string;
}

const ink = '#322e2a';
const edge = '#2e2926';
const paper = '#fff2d9';
const rust = '#c67650';
const olive = '#737959';
const charcoal = '#53514b';

function identity(seed: string) {
  let value = 2166136261;
  for (const letter of seed) value = Math.imul(value ^ letter.codePointAt(0)!, 16777619);
  return value >>> 0;
}

function canvasSize(size: number) {
  return Number.isFinite(size) && size > 0 ? size : 48;
}

function fill(d: string, color: string, outline = 0) {
  return `<path d="${d}" fill="${color}"${outline ? ` stroke="${edge}" stroke-width="${outline}" stroke-linejoin="round"` : ''}/>`;
}
function line(d: string, color: string, width: number) {
  return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

type HeadShape = 'curl' | 'ribbons' | 'nib' | 'ponytail' | 'waves' | 'swoop' | 'bun';
const heads: Record<HeadShape, string> = {
  curl: 'M-22 5C-23-7-14-17-2-18C8-18 17-20 19-27C23-16 14-12 9-12C17-11 22-4 21 4C21 14 10 19-1 19C-12 19-21 15-22 5Z',
  ribbons: 'M-21 3C-22-9-12-18 0-18C12-19 21-11 21 2C21 12 11 18 0 19C-12 20-21 14-21 3Z',
  nib: 'M-21 3C-21-7-14-16-4-18C2-20 6-21 6-27C11-23 11-18 8-15C17-12 21-4 21 4C20 14 10 20-1 19C-11 19-20 14-21 3Z',
  ponytail: 'M-21 1C-21-10-12-19 0-19C12-20 21-11 21 1C21 12 10 18-1 18C-12 18-21 12-21 1Z',
  waves: 'M-20 11C-27 9-26 0-21-3C-21-11-17-16-10-15C-7-24 1-26 7-20C13-25 21-20 20-13C26-11 26-5 22-1C23 11 12 19 0 19Q-15 20-20 11Z',
  swoop: 'M-22 3C-22-8-14-15-5-18C3-21 16-21 13-30C24-22 24-16 13-12C19-9 23-3 22 5C21 15 10 19-1 19C-13 19-22 14-22 3Z',
  bun: 'M-22 4C-22-8-12-19 0-20C12-22 22-13 22-1C22 11 13 18 2 19C-12 21-22 16-22 4Z',
};
const styles: HeadShape[] = ['curl', 'ribbons', 'nib', 'ponytail', 'waves', 'swoop'];

function hairTies(shape: HeadShape) {
  switch (shape) {
    case 'ribbons':
      return fill('M-12-15C-11-28-23-31-26-18Q-27-14-26-12Q-20-18-15-13ZM10-16C10-29 23-31 26-19Q21-23 15-14Z', ink) +
        line('M-15-15l3-2M11-17l3 2', rust, 3.3);
    case 'ponytail':
      return fill('M14 9C22 3 29 7 29 14C29 21 20 23 15 18Q12 14 14 9Z', ink) + line('M16 8l-3 6', rust, 3.3);
    case 'bun':
      return fill('M8-18C5-28 16-33 22-27C29-20 22-14 16-15Z', ink) + line('M10-21q5-1 9 4', rust, 3.4);
    default:
      return '';
  }
}

function eyes(teacher: boolean, gaze: number) {
  return `<g transform="translate(${gaze} 0)">
    <ellipse cx="-6.7" cy="1" rx="3.6" ry="5" fill="${paper}" transform="rotate(9 -6.7 1)"/>
    <ellipse cx="6" cy="0" rx="3.6" ry="5" fill="${paper}" transform="rotate(9 6 0)"/>
    <g class="${teacher ? 't-pupil' : 'eyes'}" fill="${ink}">
      <ellipse cx="-4.4" cy=".5" rx="1.9" ry="3.2"/><ellipse cx="8.3" cy="-.5" rx="1.9" ry="3.2"/>
    </g></g>`;
}

function glasses(round: boolean) {
  return round
    ? `<g fill="none" stroke="${paper}" stroke-width="1.5"><ellipse cx="-7.5" cy="2" rx="6.7" ry="7.4"/><ellipse cx="7.2" cy=".5" rx="6.6" ry="7.4"/> ${line('M-.8 2Q0 .5.9 1.5', paper, 1.5)}</g>`
    : line('M-18 1l2 .5M-15 1q-1.4 0-1.2 1.7l.4 4.7q.1 1.6 1.6 1.6l8-.3Q-5 8.6-5 7l.1-4.8Q-5 .4-6.5.6ZM-4.7 3.4Q-2 2.3.1 3M1 1q-.9 0-.9 1.5l.3 4.7q0 1.4 1.5 1.4l8.5-.2q1.3-.1 1.5-1.5l.5-5.4q0-1.2-1.3-1.2ZM13 1.1L17-.3', paper, 1.15);
}

function head(shape: HeadShape, back: boolean, teacher: boolean, gaze: number) {
  const detail = shape === 'waves'
    ? line('M-21 0C-16 1-19-10-12-9C-6-8-8-16-2-17C3-17 3-10 8-15Q13-20 17-14', '#696054', 2)
    : (shape === 'curl' ? fill('M-19 4Q-17-9-9-10Q-15-6-18 5Z', '#645c50') : '');
  const portraitTilt: Partial<Record<HeadShape, string>> = {
    nib: 'translate(-1 6) rotate(10)', ponytail: 'translate(-2 -1) scale(-1 1)',
    ribbons: 'translate(2 0) rotate(-6)', waves: 'translate(2 -1) rotate(-7)', bun: 'translate(-2 -1)',
  };
  const face = `<g transform="${portraitTilt[shape] ?? 'translate(0 0)'}">${eyes(teacher, gaze)}</g>` + fill('M12.8 12.7C16.3 10.2 18.5 6 18.7 2.8C20.5 7.4 16.9 12.4 12.8 12.7Z', rust) +
    (shape === 'curl' ? glasses(true) : shape === 'bun' ? glasses(false) : '') +
    (shape === 'ribbons' || shape === 'swoop' || shape === 'waves'
      ? fill('M-2 9Q1.4 9.3 4.7 7.8Q4.6 12.4 1.8 12.5Q-.4 12.6-2 9Z', rust)
      : line('M-1 11.5q2.2 1.6 4.1-.7', '#d3aa84', .8));
  // The existing hover/turn selector reveals the face plate on a rear-facing seat.
  return `<g class="${teacher ? 't-head' : 'head'}"><g transform="scale(${back ? -1 : 1} 1)">${hairTies(shape)}${fill(heads[shape], ink)}${detail}
    <g class="${back ? 'face' : 'face-f'}" opacity="${back ? 0 : 1}">${face}</g></g></g>`;
}

function raisedArm(teacher: boolean, visible: boolean, mirrored: boolean, sleeve: string) {
  const arm = fill('M10 23Q17 18 20 12L24-3L31-.8Q27 17 21 25Q14 31 10 23Z', sleeve, 1.1) +
    fill('M24-2Q22-4 22.1-8Q22.4-11 24-10L25-8Q24-15 27-17Q31-19 33-14Q35-10 32-4L30-.3Z', ink) +
    line('M24-2l6.1 2', paper, 1.2) +
    (teacher ? fill('M28-15l8-10q1.2-1 2.2.4l.6.9q.5 1.1-.3 1.8l-8.7 9Z', paper, .9) : '');
  return `<g class="${teacher ? 't-arm' : 'arm'}" opacity="${visible ? 1 : 0}"><g transform="scale(${mirrored ? -1 : 1} 1)">${arm}</g></g>`;
}

function book(open: boolean, color: string) {
  if (open) return fill('M-15 21Q-8 19 0 23Q6 18 16 17L13 33Q6 33-.5 37Q-7 33-16 35Z', color, 1.1) +
    fill('M-14 20Q-7 18 0 22Q7 17 15 16L14.7 18Q6 19 .1 24Q-7 21-14 22Z', paper) +
    line('M0 24l-1 10', edge, 1) + line('M5 24l6-2', paper, 1.1);
  return fill('M-13 20l18-2q1.2-.2 1.5 1.8l2 16-18 2Z', color, 1.2) +
    fill('M-11.8 20.7L5 19l.2 1.7-16.9 1.9Z', paper) + fill('M-8 24l10-1 .4 3.1-10 1Z', paper);
}

function jacket(back: boolean, coat: string, accent: string) {
  return fill('M-7 15Q-17 16-19 25L-21 37Q-11 39.5 0 39Q13 39 20 36L17 24Q15 18 7 15Z', coat, 1.2) +
    fill('M-20 33Q-5 38 19 32L20 36Q5 41-21 37Z', '#46453e') +
    (back ? fill('M-11 15Q0 18 10 15l2 3Q0 22-12 18Z', accent) :
      fill('M-10 15L.5 18l8-4 3 2.7L2 22l-2-2-3 2Z', paper) + line('M.4 22l-.7 13', '#827c6a', .9));
}

function relaxedArm(x: number, coat: string, reach: boolean) {
  const sleeve = reach ? 'M14 20Q19 21 19.8 26Q20 30 17 32L11 34L8 29L14 25Z'
    : 'M13.5 19Q18 18 19.5 23l2.5 6-6.4 3-3.2-7.5Z';
  const hand = reach ? 'M10 28q3-1.5 5 1.7q1.2 3-2 4.5q-4 2-5.4-1.5Q6.7 30 10 28Z'
    : 'M16.1 31l5.1-2.2q2.6 2.7.3 5q-3 2.9-5 .6q-1.4-1.5-.4-3.4Z';
  return `<g transform="scale(${x} 1)">${fill(sleeve, coat, 1)}${fill(hand, ink)}</g>`;
}

function studentUniform(shape: HeadShape, back: boolean, accent: string, wave: boolean) {
  const outfit = shape === 'curl' || shape === 'waves' || shape === 'ponytail' ? olive : charcoal;
  let details = '';
  if (back) {
    if (shape === 'swoop') details = fill('M9 16l4.5 1.3-25 20-5-.7Z', accent);
    else if (shape === 'curl' || shape === 'ponytail') details = line('M-12 19l-2 9M12 18l3 11', '#515440', 2);
  } else {
    switch (shape) {
      case 'curl':
      case 'nib':
        details = book(true, shape === 'curl' ? '#677054' : '#cbbd9b');
        if (shape === 'nib') details += line('M-9 29l-8-11', '#ddaa54', 2.2) + fill('M-9.7 27l.4 3.2-2.5-2.1Z', edge);
        break;
      case 'ponytail':
        details = book(false, '#bea068');
        break;
      case 'ribbons':
        details = fill('M-11 16l10 2 10-3-7 5 .4 8-3-2-2 3 1-9Z', accent);
        break;
      case 'waves':
        details = fill('M-16 22l4 1-1.5 8-5-1Z', '#8c916b') + line('M3 37l12-2', paper, 1);
        break;
      case 'swoop':
        details = fill('M-12 16l3.8-.9L12 32l-3 2.5Z', accent) +
          fill('M7 29l9-3 3 7.8q.4 1.5-1 2l-8 2q-2 .5-2-1Z', accent, 1) + line('M11 31.5l4-1', paper, 1.2);
        break;
    }
  }
  // The hands wrap the book covers at their outer edges.
  const holding = shape === 'curl' || shape === 'nib' || shape === 'ponytail';
  const hands = relaxedArm(back ? -1 : 1, outfit, !back && holding) +
    (wave ? '' : `<g class="cm-rest-arm">${relaxedArm(back ? 1 : -1, shape === 'ribbons' ? '#e0d6c0' : outfit, !back && holding)}</g>`);
  return jacket(back, outfit, shape === 'ribbons' || shape === 'swoop' ? accent : paper) + details + hands;
}

function teacherUniform(bun: boolean, back: boolean, accent: string, wave: boolean) {
  const body = fill('M-8 14Q-17 16-19 26L-20 43Q-9 46 2 45Q12 45 20 41L17 25Q15 18 8 14Z', bun ? '#605d57' : charcoal, 1.1);
  const sleeves = relaxedArm(-1, bun ? '#68635d' : charcoal, !back) +
    (wave ? '' : `<g class="cm-rest-arm">${relaxedArm(1, bun ? '#68635d' : charcoal, bun && !back)}</g>`);
  if (back) return body + line('M-12 18Q0 24 12 17M0 21v21', '#817c6e', 1) + line('M-4 19l7 .3', accent, 1.3) + sleeves;
  const lapels = fill('M-9 16l-3 4 3 1-1 2 8 6 .5-6ZM9 15l3 4-2 2 1 1-7 7-1.5-5Z', '#757066');
  const collar = fill('M-10 14l10 4 9-4 2 3-9 8-2-3-3 3-8-8Z', paper);
  if (bun) return body + lapels + collar + `<g transform="translate(2 -1) rotate(3) scale(1.15)">${book(false, '#af6544')}</g>` +
    line('M13 26l-.3-3.6', accent, 1.5) + sleeves;
  return body + lapels + collar + line('M-7 18l9 12 4-11', '#c3b89f', 1) +
    fill('M-1 28h7v6H-1Z', paper, .8) + fill('M-16 33l8 1-.8 5-8-1Z', olive) + line('M13 35l2-.5', olive, 1.6) + sleeves;
}

function legs(teacher: boolean, standing: boolean) {
  const y = teacher ? 41 : 36;
  const length = teacher || standing ? 13 : 7;
  return `<g transform="translate(0 ${y}) scale(1 ${length / 13})">${fill('M-15 0h13l-.3 10q.2 2-1.5 2.3l-8.8.6q-3.4 0-3-1.9l1.1-3.3ZM1 0h12.6L15 8q3.3 1.5 2.1 4l-12.9.3Q2.7 12 2.7 10Z', edge)}</g>`;
}

export function characterFigure(options: CharacterOptions): string {
  const hash = identity(options.seed);
  const teacher = options.role === 'teacher';
  const back = options.view === 'back';
  const wave = options.pose === 'wave';
  const shape = teacher ? (hash % 2 === 0 ? 'bun' : 'swoop') : styles[hash % styles.length];
  const accent = options.accent && /^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(options.accent) ? options.accent : rust;
  const arm = raisedArm(teacher, wave, !teacher && !back, shape === 'ribbons' ? paper : charcoal);
  const coat = teacher ? teacherUniform(shape === 'bun', back, accent, wave) : studentUniform(shape, back, accent, wave);
  const sleep = '<g class="zz" opacity="0">' + line('M18-22h4l-4 4h4m2-13h4l-4 4h4', '#80796c', 1.5) + '</g>';
  return `<g class="cm-character"><g${teacher ? ' transform="scale(1.63)"' : ''}>
    ${legs(teacher, options.pose === 'standing')}${arm}<g class="body">${coat}</g>
    ${head(shape, back, teacher, ((hash >>> 8) % 3) - 1)}${teacher ? '' : sleep}</g></g>`;
}

export function characterSvg(options: CharacterOptions, size = 48): string {
  const dimension = canvasSize(size);
  const viewport = options.role === 'teacher' ? '-73 -52 146 146'
    : options.pose === 'standing' ? '-42 -32 84 84' : '-39 -32 78 78';
  return `<svg xmlns="http://www.w3.org/2000/svg" class="ava" width="${dimension}" height="${dimension}" viewBox="${viewport}" aria-hidden="true">${characterFigure(options)}</svg>`;
}

export function assistantSvg(size = 48, state: 'idle' | 'listening' | 'working' | 'done' = 'idle'): string {
  const dimension = canvasSize(size);
  const expressions = {
    idle: eyes(false, 0) + line('M-1 10q2 2 5-1', paper, 1),
    listening: eyes(false, 1.5) + '<ellipse cx="3" cy="10" rx="1.7" ry="2" fill="#cf9168"/>',
    working: line('M-11 3l6-1M2 1l6-1M0 10l4-1', paper, 1.9),
    done: line('M-12 2q3-6 6-1M2 0q3-5 6 0', paper, 2.2) + fill('M-2 8q4 2 8-1q-.4 6-4 6q-3 0-4-5Z', rust),
  };
  // A small paper collar anchors the assistant's listening and completion expressions.
  return `<svg xmlns="http://www.w3.org/2000/svg" class="ava" width="${dimension}" height="${dimension}" viewBox="-27 -31 54 54" aria-hidden="true">
    ${fill(heads.swoop, ink)}${fill('M10 13q6-4 8-11q1 8-8 11Z', rust)}
    ${expressions[state]}${fill('M-8 17l7 2 8-2-5 5-3-1-2 1Z', '#d6bc90')}</svg>`;
}
