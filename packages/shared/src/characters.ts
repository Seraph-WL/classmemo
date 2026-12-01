import { characterPreset, safeCharacterImage, type CharacterLook, type CharacterPreset } from './character-catalog';
import { classroomProp } from './character-props';

// ClassMemo's ink-drop classroom. The desk renderer positions every figure by the center of its head.
export interface CharacterOptions {
  seed: string;
  role?: 'student' | 'teacher';
  view?: 'front' | 'back';
  pose?: 'seated' | 'standing' | 'wave';
  accent?: string;
  look?: CharacterLook;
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

type HeadShape = 'curl' | 'ribbons' | 'nib' | 'ponytail' | 'waves' | 'swoop' | 'bun' | 'bob' | 'plait' | 'quiff' | 'part';
const heads: Record<HeadShape, string> = {
  curl: 'M-22 5C-23-7-14-17-2-18C8-18 17-20 19-27C23-16 14-12 9-12C17-11 22-4 21 4C21 14 10 19-1 19C-12 19-21 15-22 5Z',
  ribbons: 'M-21 3C-22-9-12-18 0-18C12-19 21-11 21 2C21 12 11 18 0 19C-12 20-21 14-21 3Z',
  nib: 'M-21 3C-21-7-14-16-4-18C2-20 6-21 6-27C11-23 11-18 8-15C17-12 21-4 21 4C20 14 10 20-1 19C-11 19-20 14-21 3Z',
  ponytail: 'M-21 1C-21-10-12-19 0-19C12-20 21-11 21 1C21 12 10 18-1 18C-12 18-21 12-21 1Z',
  waves: 'M-20 11C-27 9-26 0-21-3C-21-11-17-16-10-15C-7-24 1-26 7-20C13-25 21-20 20-13C26-11 26-5 22-1C23 11 12 19 0 19Q-15 20-20 11Z',
  swoop: 'M-22 3C-22-8-14-15-5-18C3-21 16-21 13-30C24-22 24-16 13-12C19-9 23-3 22 5C21 15 10 19-1 19C-13 19-22 14-22 3Z',
  bob: 'M-24 13Q-21 9-22 2C-24-12-14-22-1-22 13-24 22-13 22-2Q21 9 26 14Q18 20 12 16 0 23-13 17q-6 3-11-4Z',
  plait: 'M-22 1C-22-10-13-20-2-19Q7-24 15-18C20-15 23-7 22 1Q22 17 3 19C-9 20-21 15-22 1Z',
  quiff: 'M-22 3Q-23-9-12-16q8-6 5-11 10-1 12 5 10-3 12-9 8 11-.8 18Q24-8 22 4 21 19 3 20-18 21-22 3Z',
  part: 'M-22 3q-1-11 8-17-2-2-4-3 8-7 18-5 10-6 15-6l-2 5q9-1 10 2l-5 7q6 7 4 18-1 13-20 15Q-18 20-22 3Z',
  bun: 'M-22 4C-22-8-12-19 0-20C12-22 22-13 22-1C22 11 13 18 2 19C-12 21-22 16-22 4Z',
};
const styles: HeadShape[] = ['curl', 'ribbons', 'nib', 'ponytail', 'waves', 'swoop'];

function hairTies(shape: HeadShape, accent: string) {
  switch (shape) {
    case 'ribbons':
      return fill('M-12-15C-11-28-23-31-26-18Q-27-14-26-12Q-20-18-15-13ZM10-16C10-29 23-31 26-19Q21-23 15-14Z', ink) +
        line('M-15-15l3-2M11-17l3 2', accent, 3.3);
    case 'ponytail':
      return fill('M14 9C22 3 29 7 29 14C29 21 20 23 15 18Q12 14 14 9Z', ink) + line('M16 8l-3 6', accent, 3.3);
    case 'bun':
      return fill('M8-18C5-28 16-33 22-27C29-20 22-14 16-15Z', ink) + line('M10-21q5-1 9 4', accent, 3.4);
    case 'plait':
      return fill('M-15 8q-10-1-9 6-6 4-2 9-5 4-1 8-5 4-5 7 9 0 11-7 5-4 3-9 5-4 1-9Z', ink) +
        line('M-28 30l5 2', accent, 2.7) + line('M-24 15l4 3m-7 5 4 2', '#655c50', 1.4);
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

const hairDetail: Partial<Record<HeadShape, string>> = {
  bob: line('M-17-4q1-10 11-13M9-17q7 4 8 11', '#665e50', 1.5),
  plait: line('M-16-8q6-1 12-8m2 0q6 5 12 5', '#655b4d', 1.6),
  quiff: line('M-9-13q8-2 9-8m4 5q7-2 10-6', '#6b6053', 1.6),
  part: line('M-15-12q9 0 17-7 8-6 13-5', '#665e50', 1.7),
};

function head(shape: HeadShape, back: boolean, teacher: boolean, gaze: number, hairAccent = rust) {
  const detail = hairDetail[shape] ?? (shape === 'waves'
    ? line('M-21 0C-16 1-19-10-12-9C-6-8-8-16-2-17C3-17 3-10 8-15Q13-20 17-14', '#696054', 2)
    : (shape === 'curl' ? fill('M-19 4Q-17-9-9-10Q-15-6-18 5Z', '#645c50') : ''));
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
  return `<g class="${teacher ? 't-head' : 'head'}"><g transform="scale(${back ? -1 : 1} 1)">${hairTies(shape, hairAccent)}${fill(heads[shape], ink)}${detail}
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

// The near elbow bends around the torso as the forearm reaches the worktop.
function deskArm(side: number, coat: string, back: boolean) {
  const sleeve = back
    ? 'M13 20Q18 17 24 21l6 3-1-12 5-1 3 15q1 7-5 7-6 0-13-6l-7-4Z'
    : 'M13 19q5-1 8 6l3 4 4-.3 1 5-7 1q-4 0-6-4l-5-7Z';
  const cuff = back ? 'M29 12l5-1-.6-4.3-5 .6Z' : 'M25 28.7l4-.4 1.1 5-4.5.7Z';
  const hand = back ? 'M28.5 8q-1-2.5-2.5-4-2-2-1-3.5 2-1.5 4.5.5l3.5 3q1.5 2-.2 3.4Z' : 'M29 29q4-2 6 .5 2 3-1 4l-4 .2Z';
  return `<g transform="scale(${side} 1)">${fill(sleeve, coat, 1)}${fill(cuff, paper, .8)}${fill(hand, ink)}</g>`;
}

function studentUniform(shape: HeadShape, back: boolean, accent: string, wave: boolean, seated: boolean) {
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
    (wave ? '' : `<g class="cm-rest-arm">${seated ? deskArm(back ? 1 : -1, outfit, back) : relaxedArm(back ? 1 : -1, shape === 'ribbons' ? '#e0d6c0' : outfit, !back && holding)}</g>`);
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

type TeacherOutfit = 'jacket' | 'lab' | 'apron' | 'track' | 'wrap';
const teacherOutfits: Partial<Record<string, TeacherOutfit>> = {
  chinese: 'wrap', history: 'wrap', music: 'wrap', civics: 'wrap',
  biology: 'lab', chemistry: 'lab', physics: 'lab', science: 'lab',
  art: 'apron', labor: 'apron', technology: 'apron', practice: 'apron', sport: 'track',
};

function presetHead(preset: CharacterPreset): HeadShape {
  const female: HeadShape[] = preset.kind === 'teacher' ? ['bun', 'bob', 'plait', 'ponytail'] : ['ribbons', 'ponytail', 'bob', 'plait'];
  const male: HeadShape[] = ['quiff', 'curl', 'part', 'waves', 'nib', 'swoop'];
  const shapes = preset.gender === 'F' ? female : male;
  return shapes[identity(preset.key + preset.kind) % shapes.length];
}

function teacherOutfit(key: string, back: boolean, accent: string) {
  const cut = teacherOutfits[key] ?? 'jacket';
  const coat = { jacket: '#575f5c', lab: '#dddac6', apron: '#83927d', track: accent, wrap: '#626b73' }[cut];
  const hem = fill('M-8 14Q-17 16-19 25l-2 18q10 4 20 2 11 2 22-3l-4-18q-2-7-9-10Z', coat, 1.2);
  let details: string;
  switch (cut) {
    case 'lab':
      details = back ? line('M-13 19q13 6 26 0M0 22v20', '#a3a28e', 1.2) +
        fill('M-10 30q10 2 20-.4v3q-10 2-20 .4Z', accent, .6) :
        fill('M-9 15l9 1.5 9-2L2 28Z', accent) + fill('M-9 15l-4 6 5 1-1 3 10 6-3-7Zm18-.3 4 5-4 2 1 2-9 7 2-7Z', paper, .85) +
        line('M.7 29v13M6 31h8v6q-3 4-8 0Z', '#969683', 1) + line('M10 31v-4', accent, 2);
      break;
    case 'apron':
      details = back ? line('M-12 17L12 35M12 17l-25 19', paper, 2.9) + line('M-17 35q17 4 34-1', accent, 2.5) :
        fill('M-10 16l3 1 1 5h11l2-6 3-.4-2 10 6 16q-13 4-28 1l5-17Z', accent, 1.1) +
        fill('M-6 28l13-.4-.5 6q-6 5-12 .7Z', '#c7baa0', 1) + line('M.2 29v5', '#897960', 1);
      break;
    case 'track':
      details = line('M-11 17q-6 6-7 16M11 17q6 6 7 15', paper, 2.8) +
        (back ? line('M-15 23q15 8 30-1', paper, 2.2) : fill('M-8 16l8 1 8-2-4 8-4-3-4 3Z', '#434b4a', .8) +
          line('M0 21v22m-16-4 6-5m19-1 7 5', paper, 1.2));
      break;
    case 'wrap':
      details = back ? line('M-11 17q10 9 23-.5', accent, 2.7) + line('M0 24v18', '#a7ab96', 1.3) :
        fill('M-9 15l8 1 8-2 4 3-12 11-3-2 8-9-4 1-6 1Z', paper) +
        line('M11 18Q8 23 6 24v19', accent, 2.5) + line('M3 30h6m-6 5h6', '#dac79e', 1.7);
      break;
    default:
      details = back ? line('M-13 19q12 8 26-.5', accent, 2.8) + line('M1 24v19', '#929383', 1.3) :
        fill('M-10 15l10 2 10-3-4 11-6 7-6-7Z', paper, .8) +
        fill('M-2 20l4-.5 1.8 6-2.5 4-2-3Z', accent) +
        fill('M-10 16l-4 5 5 1-2 3L0 33ZM10 15l5 5-5 2 2 3-12 8Z', '#79827b', .8) +
        line('M0 33v10m7-10 7-1', '#b4b2a1', 1.2);
      break;
  }
  return { coat, body: hem + details };
}

function pupilOutfit(preset: CharacterPreset, back: boolean, accent: string) {
  if (preset.kind === 'committee') {
    const coat = '#d4c9ac';
    const vest = fill('M-11 16l5-1q6 5 12-.5l6 2q-3 7 4 13l2 7q-8 3-17 3-10 0-19-2l2-9q7-8 5-12Z', '#586a68', 1);
    const detail = back ? line('M-12 19q13 7 24-.5M-10 34q10 2 20-.5', accent, 2) :
      fill('M-7 15l7 3 7-4 3 2-7 8-3-3-3 3-8-7Z', paper) +
      fill('M-2 21h4l2 9-3 4-3-3Z', accent) + line('M-12 31l5 1', paper, 1.3);
    return { coat, body: jacket(back, coat, paper) + vest + detail };
  }
  const coat = accent;
  const backYoke = fill('M-12 16q12 5 24-1l4 7q-9 1-16 8-7-5-16-7Z', '#ece4c9', .85) +
    line('M-11 21q5 .5 11 5 5-4 11-6', '#66746c', 1.2);
  const frontYoke = fill('M-11 16q4-2 8 0l4 2 8-4 4 3-6 4-6 7-6-7Z', '#eee7cf', .8) +
    fill('M-2 22l2-2 2 2 2 7-3-1-2 3Z', '#576961');
  return { coat, body: jacket(back, coat, accent) + (back ? backYoke : frontYoke) };
}

function dressedFigure(preset: CharacterPreset, back: boolean, wave: boolean, teacher: boolean, accent: string, seated: boolean) {
  const { coat, body } = preset.kind === 'teacher' ? teacherOutfit(preset.key, back, accent) : pupilOutfit(preset, back, accent);
  // The opposite hand stays free for the existing chalk / raised-hand gesture.
  const propSide = teacher || back ? -1 : 1;
  const heldSleeve = back ? 'M13 18q5-1 8 5l2 6-7 4-4-9Z' : 'M14 20q5 1 6 6 0 4-3 6l-6 2-3-5 6-4Z';
  const sleeve = `<g transform="scale(${propSide} 1)">${fill(heldSleeve, coat, 1)}</g>`;
  const freeArm = wave ? '' : `<g class="cm-rest-arm">${seated ? deskArm(-propSide, coat, back) : relaxedArm(-propSide, coat, false)}</g>`;
  const x = back ? 21 : 16;
  const prop = `<g transform="scale(${propSide} 1)"><g class="cm-prop" transform="translate(${x} 23) rotate(${back ? 8 : -7})">${classroomProp(preset.key)}</g>` +
    fill(`M${x - 6} 28q2-2 3-.5l1 2q2-2 3-.4 1.6 2.1-1.7 4.4-4 2.4-6-1.1-1-2.5.7-4.4Z`, ink) + '</g>';
  return { body: body + freeArm + sleeve, arm: raisedArm(teacher, wave, propSide === 1, coat), prop };
}

function roleIsTeacher(options: CharacterOptions, preset?: CharacterPreset) {
  return options.role ? options.role === 'teacher' : preset?.kind === 'teacher';
}

const validColor = (color: unknown): color is string => typeof color === 'string' && /^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(color);

export function characterFigure(options: CharacterOptions): string {
  const hash = identity(options.seed);
  const preset = options.look && characterPreset(options.look.baseId);
  const teacher = roleIsTeacher(options, preset);
  const back = options.view === 'back';
  const wave = options.pose === 'wave';
  const accent = validColor(options.look?.accent) ? options.look.accent : validColor(options.accent) ? options.accent : preset?.color ?? rust;
  const shape = preset ? presetHead(preset) : teacher ? (hash % 2 === 0 ? 'bun' : 'swoop') : styles[hash % styles.length];
  const sleep = '<g class="zz" opacity="0">' + line('M18-22h4l-4 4h4m2-13h4l-4 4h4', '#80796c', 1.5) + '</g>';
  const custom = safeCharacterImage(back ? options.look?.backImage : options.look?.frontImage);
  const wrapped = (figure: string) => `<g class="cm-character"><g${teacher ? ' transform="scale(1.63)"' : ''}>${figure}${teacher ? '' : sleep}</g></g>`;
  const seated = !teacher && options.pose === 'seated';
  if (custom) {
    // Frame the uploaded silhouette from the crown to the lap for the chair.
    const height = seated ? 88 : teacher ? 83 : 74;
    const width = seated ? 82 : 70;
    const arm = raisedArm(teacher, wave, !teacher && !back, accent);
    const portrait = `<image class="${teacher ? 't-head' : 'head'}" x="${-width / 2}" y="-30" width="${width}" height="${height}" preserveAspectRatio="xMidYMid meet" href="${custom}"/>`;
    return wrapped((seated ? `<svg x="-41" y="-30" width="82" height="69" viewBox="-41 -30 82 69" overflow="hidden">${portrait}</svg>` : portrait) + arm);
  }
  const dressed = preset && dressedFigure(preset, back, wave, teacher, accent, seated);
  const arm = dressed?.arm ?? raisedArm(teacher, wave, !teacher && !back, shape === 'ribbons' ? paper : charcoal);
  const coat = dressed?.body ?? (teacher ? teacherUniform(shape === 'bun', back, accent, wave) : studentUniform(shape, back, accent, wave, seated));
  return wrapped(legs(teacher, options.pose === 'standing') + arm + `<g class="body">${coat}</g>` +
    head(shape, back, teacher, ((hash >>> 8) % 3) - 1, preset ? accent : rust) + (dressed?.prop ?? ''));
}

export function characterSvg(options: CharacterOptions, size = 48): string {
  const dimension = canvasSize(size);
  const viewport = roleIsTeacher(options, options.look && characterPreset(options.look.baseId)) ? '-73 -52 146 146'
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
