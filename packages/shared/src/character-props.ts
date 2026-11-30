// Each object is drawn around the grip of the hand. Keep the silhouette and one
// identifying feature readable even when the whole character occupies 48 px.
const ink = '#362f2b';
const cream = '#fff0cd';
const clay = '#bc6749';
const ochre = '#daa651';
const teal = '#64958b';
const leaf = '#889b68';
const blue = '#7993a5';
const wood = '#ad7952';

function shape(d: string, fill: string, width = 1.25) {
  return `<path d="${d}" fill="${fill}" stroke="${ink}" stroke-width="${width}" stroke-linejoin="round" fill-rule="evenodd"/>`;
}

function stroke(d: string, color = ink, width = 1.4) {
  return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"/>`;
}

function oval(x: number, y: number, rx: number, ry: number, color: string, width = 1.25) {
  return `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${color}" stroke="${ink}" stroke-width="${width}"/>`;
}

const props: Record<string, string> = {
  // A brush with a bamboo ferrule rests across a half-unrolled calligraphy sheet.
  chinese: shape('M-9-8Q-5-10-1-7L6-4 3 8-7 5Q-11 5-10 2Z', cream) +
    stroke('M-8-5l6 2M-8-2l4 1', wood, 1) +
    shape('M-1 4L8-16l2 1L1 5Z', ochre) + shape('M-1 2l3 1Q1 9-4 11q2-3 3-9Z', ink),
  math: shape('M-12 8L6-16 12 6ZM-4 2l8-10 2 9Z', ochre) +
    stroke('M-6 7l-.1-2M0 6l-.2-2M7 5l-.2-2'),
  english: shape('M-11-4q6-2 11 1 5-4 11-4L10 6Q4 6 0 10q-5-3-11-2Z', '#647f95') +
    stroke('M0-2v9M-8-1l5 1', cream, 1.2) +
    shape('M-4-14q1-3 5-3h6q5 0 5 4v3q0 4-4 4H3l-4 3 1-4q-5 0-5-4Z', cream) +
    stroke('M0-11h6', blue, 1.8),
  physics: shape('M-10-13l6 1-2 10q-.8 5 3.8 6 4.8 1 5.9-4l2-10 6 1-2.5 11Q7 12-4 10-15 8-12 0Z', clay) +
    shape('M-10-13l6 1-1 5-6-1ZM5.7-10l6 1-1 5-6-1Z', cream, 1),
  chemistry: shape('M-3-16h8v3H4v7L12 5q1 3-2 4H-9q-4 0-2-4L-2-6v-7h-1Z', cream) +
    shape('M-6 1q4-3 8-1t5 0l4 6q.5 1-1 1H-9q-2 0-1-1Z', teal, .85) +
    oval(2, -3, 1, 1, teal, 0) + oval(4, 3, 1.15, 1.15, cream, 0),
  biology: shape('M-2 4Q-15 1-13-11-1-12 1-2Z', leaf) +
    shape('M0-1Q-2-14 12-18 15-5 3 0Z', '#68916b') +
    stroke('M-5 10Q-1 0 8-12M-1 2l-8-9', '#47563e', 1.8),
  // The raised handles and tripod feet distinguish the bronze ding.
  history: shape('M-10-7v-5q0-3 3-3t3 3v5h-2v-5q0-1-1-1t-1 1v5ZM4-7v-5q0-3 3-3t3 3v5H8v-5q0-1-1-1t-1 1v5Z', teal) +
    shape('M-9 0l4 1-2 9h-3ZM5 1l3-1 2 10H7ZM-1 1h3v7h-3Z', '#6c7865') +
    shape('M-12-8q12-3 24 0L10 0Q6 6 0 6q-9 0-11-6Z', teal) +
    stroke('M-10-4q10 3 20-1M-6-1l3 2 3-2 3 2 3-2', '#475e56', 1.3),
  geography: stroke('M6-17q12 8 5 18Q8 6 1 7v3m-6 0H7', ochre, 3) +
    oval(0, -5, 9.5, 9.5, blue) + shape('M-7-10l5-3 4 1-2 4-3 1-1 4-3-2ZM4-6l4 1-1 4-4 4-1-4Z', leaf, .75),
  civics: stroke('M0-13v20m-6 1H6m-16-17 19-3', ochre, 2.8) +
    stroke('M-9-8l-4 9h8Zm17-3-4 9h8Z', ink, 1.05) +
    shape('M-14 0h10q-2 7-6 5-3 0-4-5ZM3-3h10q-1 6-5 6-4-1-5-6Z', ochre),
  politics: shape('M-6 6q3-3 6-3h5q5 0 6 4v2H-6Z', teal) +
    stroke('M1 3q-4-5 1-10l2-3', ink, 3) +
    shape('M0-11l4-7q2-3 5-1t2 4l-5 7q-2 2-4 0Z', '#8c999b') +
    stroke('M5-16l3 2m-5 1 3 2', cream, 1.1),
  science: shape('M-1-1l4-3 9 11q1.5 2-1 4t-4-1Z', wood) +
    oval(-3, -7, 9, 9, ochre) + oval(-3, -7, 6.5, 6.5, '#c1dad1', 1) +
    stroke('M-7-7q0-3 3-4', '#fff7db', 1.8),
  sport: oval(0, -3, 11.5, 11.5, '#d28a53') +
    stroke('M-11-6Q-2-3 11 0M-5-13q5 9 6 21M-11 0q7-2 8-13M4 7Q1 0 9-9', '#6b4834', 1.4),
  music: shape('M-6-5q4-3 7 0l6-10-1-2 3-4 5 3-2 4h-2L4-3q2 3-1 6-2 0-3 3-3 5-8 3-6-2-5-7 0-3 3-5 3-1 4-2Z', ochre) +
    oval(-4, 1, 2.5, 2.5, ink, 0) + stroke('M-6 5L8-14', cream, .95) +
    stroke('M-9 5l5 3', '#705040', 1.4),
  art: shape('M-12 0q-1-10 10-13 10-2 14 6 2 5-3 6-5 0-4 4 0 6-6 6-7 0-11-9ZM1 3q1.7-2 3 0-.2 3-2 2-1.5-.1-1-2Z', '#e5be82') +
    oval(-7, -4, 2.4, 2.4, clay, .7) + oval(-1, -8, 2.4, 2.4, blue, .7) + oval(6, -7, 2.4, 2.4, teal, .7),
  computing: shape('M-12-13h19q1 0 1 2l1 13H-10Z', '#5d6a6c') +
    shape('M-10-11H6L7 0H-8Z', '#9abfba', .8) + stroke('M-6-6l2 2-2 2m5-1h4', ink, 1.1) +
    shape('M-10 2H9l5 5-20 1-6-4Z', '#b5bbb1'),
  labor: shape('M-7 1l10-14q1-2 3 0 1 1 0 3L-4 4Z', wood) +
    shape('M-7-2l8 7q-2 4-6 5l-8 2q0-8 2-11Z', '#82938a') +
    stroke('M-3 3l-6 5', '#d8d9b7'),
  technology: shape('M-11-12l5 .4-.3 5 5 .4.3-5 4 .4-.4 9-2 1L0 8l-4-.3.7-9-8-1ZM-10-4 13-2.5l-.4 4-23-2Z', '#a2afac') +
    stroke('M4-.6l-.2 2M8-.4l-.2 2', ink, 1),
  practice: stroke('M-3-14q-1-6 3-6t3 6', wood, 2) +
    oval(0, -4, 11, 11, ochre) + oval(0, -4, 8.4, 8.4, cream, 1) +
    shape('M-5 2l3-8 8-5-4 9Z', teal, .8) + shape('M-2-6l8-5-4 9Z', clay, .8),

  monitor: shape('M-9-15q4-3 10 0 7 3 12-1l-3 6 3 4q-6 3-12 0-5-2-9 0Z', clay) +
    stroke('M-10-16l4 25', ink, 3) + stroke('M-4-11q3-.6 7 1', cream),
  deputy: oval(-2, -9, 6.3, 6.3, ochre) + oval(-2, -9, 3.6, 3.6, cream, 1) +
    shape('M-5-5l4 1-5 13-5-2 1-3 2 1 1-2-2-1Z', '#a6ac9c') +
    shape('M0-6l3-2 9 12-2 2-1-1-2 2-2-2 2-1Z', ochre),
  study: shape('M-11 0L4-4l9 5-15 6-9-3Z', clay) +
    shape('M-9-5l15-3 6 4v4L-3 4l-6-3Z', blue) +
    shape('M-12-9L3-13l8 4v4L-5 0l-7-4Z', leaf) +
    stroke('M-4-2l13-4M-2 2 10-2M-2 5l13-4', cream, 1.3),
  discipline: shape('M-8-13l16 1-1 20-18-1Z', wood) +
    shape('M-7-11l13 1-1 16-14-.6Z', cream, .8) +
    shape('M-3-15l8 .5-.4 4-8-.6Z', '#9caaa5') +
    stroke('M-6-6l1.5 1.5 3-3m.5 3 4 .2M-7 0l1.5 1.5 3-3m1 3h4', teal, 1.3),
  athletics: stroke('M1-4q8-3 7-10-1-4-6-4-4 0-6 4', clay, 1.9) +
    shape('M-7-6q6-3 10 2l9-.5v5l-10 1q-3 8-10 5-5-2-4-7 1-4 5-5Z', ochre) +
    oval(-4, 1, 3, 3, '#bc8650', 1) + stroke('M4-2h5', ink, 1.3),
  culture: shape('M-12-13q7 3 14 0v9Q0 1-5 3-13 0-12-7Z', clay) +
    stroke('M-9-7l3 .5m2-.5 3-.5m-7 6q2-2 5-1', cream, 1.2) +
    shape('M-1-9q6 3 14-1l-1 9q-2 6-7 9-7-2-7-10Z', cream) +
    stroke('M1-3l3 1m3-1 3-1M2 2q3 5 6-1', ink, 1.3),
  service: shape('M-4-2l9-15q1-2 3 0L-1 1Z', wood) +
    shape('M-5-4l7 4-2 6-6 6-9-7 7-7Z', ochre) +
    stroke('M-6-2l7 4M-7 2l-4 5m7-4-4 6', '#835a3d'),
  publicity: shape('M-1 0l4-.4 2 8-4 1Z', wood) +
    shape('M-12-8Q-4-5 6-9l3 10Q0-2-10 3Z', cream) +
    shape('M5-9q2-4 4-1l3 11q0 3-3 2Z', clay) +
    shape('M-12-8l3 .8 1.4 9.5-3.6.7Z', teal),
  wellbeing: shape('M0 8Q-14 0-12-7q1-7 7-7 4 0 6 4 4-6 9-3 6 4 2 10Q9 2 0 8Z', '#c98474') +
    stroke('M-8-8q1-3 4-2', '#f5cbb0', 1.6),
  group: shape('M-6-6l6 1-2 14-3-3-4 2ZM0-6l5-1 5 13-4-1-2 3Z', clay) +
    shape('M0-17l3 2 4-.1 1.2 3.4 3 2.2-1.3 3.5.3 3.1-3.6 1.5-2.1 2.8L1-.9l-3.3.7-2.2-2.6-3.5-1 .1-3.5-1.4-3 2.8-2.6 1-3.1 3.5.2Z', ochre) + oval(1, -8, 4.2, 4.2, cream, 1),
  life: stroke('M4-7q9-6 9 0 1 6-6 8', teal, 3.2) +
    shape('M-6-8L6-7l2 14q-7 4-15 0L-8 1l-6-6 1-3 8 5Z', teal) +
    shape('M-16-7l4-4 2 3-4 4Z', ochre, .9) + stroke('M-5-7l10 1', cream),
  league: shape('M-11-12q8-3 13-1l9 6L6 8Q0 7-3 1l-6 5 2-10Z', clay) +
    stroke('M-9-11l9 7 9-4M1-3l4 7', '#ebac79', 1.3) +
    shape('M-2-5l4-1 2 3-4 2Z', ochre, .8),
};

export function classroomProp(key: string) {
  return props[key] ?? '';
}
