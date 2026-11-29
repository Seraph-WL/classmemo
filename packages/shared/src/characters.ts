// ClassMemo original vector artwork. The scene anchors each figure at its head center.
export interface CharacterOptions {
  seed: string;
  role?: 'student' | 'teacher';
  view?: 'front' | 'back';
  pose?: 'seated' | 'standing' | 'wave';
  accent?: string;
}

const ink = '#292925';
const charcoal = '#444642';
const paper = '#fff8e9';
const orange = '#e3663c';
const skinTones = ['#f8e5cc', '#ecc9a9', '#dfb38f', '#ffead4'];

function identity(seed: string) {
  let value = 2166136261;
  for (const letter of seed) value = Math.imul(value ^ letter.codePointAt(0)!, 16777619);
  return value >>> 0;
}

function solidColor(color: string | undefined) {
  return color && /^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(color) ? color : orange;
}

function canvasSize(size: number) {
  return Number.isFinite(size) && size > 0 ? size : 48;
}

// Each shape is drawn twice in the rear view. Turning reveals the face and fringe
// over the rear hair silhouette without moving a desk or replacing its hit target.
const haircuts = [
  { outer: 'M-20 4V-7Q-20-20-7-21L7-23Q18-24 19-13L21-8V4L15 12H-15Z', fringe: 'M-20 1V-10Q-18-20-8-21L8-23Q19-24 19-12L20 1L15 0L12-10Q1-4-11-6L-15 2Z', seam: 'M-12-14Q-4-15 6-18' },
  { outer: 'M-20 8L-19-9Q-18-21-4-21H7Q19-20 20-8L22 13Q21 18 15 18H-16Q-23 18-21 11Z', fringe: 'M-21 14L-19-10Q-17-21-4-21H7Q18-21 20-8L21 15L15 15L14-7H7L4-11L3-7H-13L-15 15Z', seam: 'M-13-12Q-10-16-6-16M14-1L15 9' },
  { outer: 'M-19 5L-21-5Q-24-12-17-15Q-18-23-10-22Q-4-28 2-23Q9-27 14-20Q22-21 21-12Q25-7 20 0L17 11H-15Z', fringe: 'M-19 4L-21-5Q-24-12-17-15Q-18-23-10-22Q-4-28 2-23Q9-27 14-20Q22-21 21-12Q25-7 19 1L15 1L13-7Q9-5 6-9Q0-4-5-8Q-10-4-14-6L-15 3Z', seam: 'M-13-15Q-11-19-7-17M4-18Q9-20 11-15' },
  { outer: 'M-21 3V-9Q-19-21-4-21Q8-23 15-16Q22-17 21-8L20 8L16 13H-16Z', fringe: 'M-21 3V-9Q-19-21-4-21Q7-23 13-17Q21-17 21-8L20 3H15L13-9L7-12Q0-3-13-3L-15 4Z', seam: 'M-13-10Q-3-11 3-17' },
  { outer: 'M-20 6V-8Q-19-19-7-21Q1-23 8-20Q18-18 20-7L21 6L16 12H-16Z M7-19Q9-28 18-26Q27-24 24-17Q23-11 17-12Z', fringe: 'M-20 4V-8Q-19-20-7-21Q6-24 15-16Q21-12 20 4H16L13-8Q5-8-1-14Q-5-8-14-6L-16 4Z', seam: 'M-12-13Q-7-14-4-18M12-21L18-19' },
];

function head(hash: number, back: boolean, teacher: boolean, skin: string, accent: string) {
  const cut = haircuts[hash % haircuts.length];
  const base = '<rect x="-18" y="-17" width="36" height="35" rx="11" fill="' + ink + '"/>';
  const glasses = teacher || (hash >>> 8) % 5 === 0
    ? '<path d="M-15-1H-3V3Q-3 7-8 7H-10Q-15 7-15 3ZM3-1H15V3Q15 7 10 7H8Q3 7 3 3ZM-3 1H3" fill="none" stroke="' + ink + '" stroke-width="1.6"/>'
    : '';
  const face = `<g class="${back ? 'face' : 'face-f'}" opacity="${back ? 0 : 1}">
    <rect x="-21" y="0" width="42" height="8" rx="4" fill="${skin}" stroke="${ink}" stroke-width="1.6"/>
    <rect x="-17" y="-16" width="34" height="33" rx="10" fill="${skin}" stroke="${ink}" stroke-width="1.6"/>
    <path d="${cut.fringe}" fill="${ink}"/>
    <path d="${cut.seam}" fill="none" stroke="#737267" stroke-width="1.5" stroke-linecap="round"/>
    <g class="${teacher ? 't-pupil' : 'eyes'}" fill="${ink}"><rect x="-10" y="0" width="3.5" height="4.7" rx="1.75"/><rect x="6.5" y="0" width="3.5" height="4.7" rx="1.75"/></g>
    ${glasses}<path d="M-3 10Q0 12 3 10" fill="none" stroke="#875f4a" stroke-width="1.6" stroke-linecap="round"/>
  </g>`;
  // The front plate opacity on a rear figure is driven by the scene's hover/turn rule.
  return `<g class="${teacher ? 't-head' : 'head'}"><g${teacher ? ' transform="scale(1.39)"' : ''}>
    ${back ? `<rect x="-20" y="1" width="40" height="7" rx="3.5" fill="${skin}" stroke="${ink}" stroke-width="1.5"/>` : ''}
    ${base}<path d="${cut.outer}" fill="${ink}"/>
    <path d="M-17 4Q-18 16-8 17H8Q18 16 18 4" fill="${ink}"/>
    <path d="${cut.seam}" fill="none" stroke="#77766c" stroke-width="1.8" stroke-linecap="round"/>
    ${back ? '<path d="M-11 10Q-8 14-2 14M2 14Q5 14 8 12" fill="none" stroke="#64645b" stroke-width="1.2" stroke-linecap="round"/>' : ''}
    ${face}${hash % 5 === 4 ? `<path d="M12-20L18-17" stroke="${accent}" stroke-width="2.8" stroke-linecap="round"/>` : ''}
  </g></g>`;
}

function raisedArm(teacher: boolean, back: boolean, wave: boolean, skin: string) {
  const hand = `<path d="M15 28Q21 17 24 2L26-12" fill="none" stroke="${ink}" stroke-width="10" stroke-linecap="round"/>
    <path d="M22-10L22-15L18-21Q17-24 20-24L24-21L23-28Q23-31 26-30L28-24L28-30Q29-33 31-30L32-24L33-27Q35-29 36-26L35-17Q35-13 31-10Z" fill="${skin}" stroke="${ink}" stroke-width="1.6" stroke-linejoin="round"/>`;
  return `<g class="${teacher ? 't-arm' : 'arm'}" opacity="${wave ? 1 : 0}"><g transform="scale(${teacher ? 1.65 : back ? 1 : -1} ${teacher ? 1.65 : 1})">${hand}</g></g>`;
}

export function characterFigure(options: CharacterOptions): string {
  const hash = identity(options.seed);
  const teacher = options.role === 'teacher';
  const back = options.view === 'back';
  const skin = skinTones[(hash >>> 6) % skinTones.length];
  const accent = solidColor(options.accent);
  const arm = raisedArm(teacher, back, options.pose === 'wave', skin);
  const neck = `<path d="M-6 11H6V22Q0 27-6 22Z" fill="${skin}" stroke="${ink}" stroke-width="1.5"/>`;
  const student = `<path class="body" d="M-22 44L-20 29Q-19 20-8 17H8Q19 20 20 29L22 44Z" fill="${charcoal}" stroke="${ink}" stroke-width="1.6"/>
    ${neck}${back ? `<path d="M-14 20Q0 30 14 20L13 24Q0 33-13 24Z" fill="#73746b"/><path d="M-4 23H4V26H-4Z" fill="${accent}"/>`
    : `<path d="M-8 17L0 22L-5 28L-11 19ZM8 17L0 22L5 28L11 19Z" fill="${paper}"/><path d="M0 24V42" stroke="#73746b" stroke-width="1.4"/><path d="M8 32H16V36H8Z" fill="${accent}"/>`}`;
  const coat = `<path d="M-43 92L-39 56Q-37 37-24 31L-11 24H11L24 31Q37 37 39 56L43 92Z" fill="${charcoal}" stroke="${ink}" stroke-width="2.4"/>
    <g transform="scale(1.5)">${neck}</g>
    ${back ? `<path d="M-25 33Q0 50 25 33M0 40V89" fill="none" stroke="#74766d" stroke-width="2"/><rect x="-7" y="33" width="14" height="4" rx="2" fill="${accent}"/>`
    : `<path d="M-12 24L0 32L12 24L4 51H-3Z" fill="${paper}"/><path d="M-15 24L-22 38L-12 43L-17 48L-2 66L0 33ZM15 24L21 38L12 43L16 48L0 65L3 37Z" fill="#65665f"/>
    <path d="M1 64V91" stroke="${ink}" stroke-width="2"/><rect x="14" y="51" width="15" height="19" rx="2" fill="${paper}" transform="rotate(5 21 60)"/><path d="M19 51L25 52L24 59L21 57L18 59Z" fill="${accent}"/>
    <circle cx="5" cy="76" r="2" fill="#99988c"/>`}`;
  const sleep = '<g class="zz" opacity="0" fill="none" stroke="#787a71" stroke-width="2" stroke-linejoin="round"><path d="M16-22H22L16-16H22M24-31H29L24-26H29"/></g>';
  const legs = options.pose === 'standing' && !teacher
    ? `<path d="M-19 43H19L16 56H3L0 46L-3 56H-16Z" fill="${ink}"/>` : '';
  return `<g class="cm-character">${legs}${arm}${teacher ? coat : student}${head(hash, back, teacher, skin, accent)}${teacher ? '' : sleep}</g>`;
}

export function characterSvg(options: CharacterOptions, size = 48): string {
  const dimension = canvasSize(size);
  let viewport = '-39 -29 78 78';
  if (options.role === 'teacher') viewport = options.pose === 'wave' ? '-72 -53 148 148' : '-66 -37 132 132';
  else if (options.pose === 'standing') viewport = '-44 -29 88 88';
  else if (options.pose === 'wave') viewport = '-42 -34 84 84';
  return `<svg xmlns="http://www.w3.org/2000/svg" class="ava" width="${dimension}" height="${dimension}" viewBox="${viewport}" aria-hidden="true">${characterFigure(options)}</svg>`;
}

export function assistantSvg(size = 48, state: 'idle' | 'listening' | 'working' | 'done' = 'idle'): string {
  const dimension = canvasSize(size);
  const expressions = {
    idle: '<path d="M22 29v4m12-4v4"/><path d="M25 38q3 2 6-1" stroke-width="2"/>',
    listening: '<path d="M22 29v4m12-5v4"/><circle cx="28" cy="38" r="1.8" fill="#292925" stroke="none"/>',
    working: '<path d="M22 32v1m12-1v1"/><path d="M21 27h4m7 0h4M27 38h3" stroke-width="1.8"/>',
    done: '<path d="M19 32q3-5 6 0m6 0q3-5 6 0"/><path d="M25 37q3 5 7-1" stroke-width="2"/>',
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" class="ava" width="${dimension}" height="${dimension}" viewBox="0 0 64 64" aria-hidden="true">
    <path d="M19 8H45Q55 8 55 18V39Q55 48 47 49H29L19 56Q16 58 16 54V49Q8 47 8 39V21Q8 12 16 11Z" fill="${ink}"/>
    <path d="M20 15H43Q48 15 48 20V37Q48 42 43 42H25L21 46V42H18Q14 42 14 37V22Q14 16 20 15Z" fill="${paper}"/>
    <path d="M37 11H44V24L40.5 21L37 24Z" fill="${orange}"/>
    <g fill="none" stroke="${ink}" stroke-width="3.3" stroke-linecap="round" stroke-linejoin="round">${expressions[state]}</g>
    <path d="M52 21V38" stroke="#76776d" stroke-width="1.8" stroke-linecap="round"/>
  </svg>`;
}
