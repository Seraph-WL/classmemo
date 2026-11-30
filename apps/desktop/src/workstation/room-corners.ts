// Compact versions of the workbench's white book cabinet, reading rug,
// twin pails, broom and mop. All artwork and captions are fixed public content.
const books = ['#e5483b', '#8ab1dd', '#edb14b', '#63aaa2', '#a495bc', '#dcafa4', '#d8bc78'];
const library =
  '<rect x="-35" y="-27" width="70" height="52" rx="9" fill="#f1ede3" stroke="#d8d0bc"/>' +
  '<rect x="-29" y="-22" width="58" height="20" rx="3" fill="#fffdf7" stroke="#baae99"/>' +
  books.map((color, i) => '<rect x="' + (-25 + 7 * i) + '" y="-19" width="5" height="' + (11 + i % 3 * 2) + '" rx="1" fill="' + color + '"/>').join('') +
  '<circle cx="1" cy="12" r="11" fill="#fffdfa" stroke="#c4b9a6"/><path d="M-7 8q4-2 8 0q4-2 8 0v9q-4-2-8 0q-4-2-8 0z" fill="#fff8e7" stroke="#a89c85"/><path d="M1 8v9" stroke="#c9bc9e"/>';
const cleaning =
  '<ellipse cx="-20" cy="9" rx="11" ry="10" fill="#e5e5df" stroke="#b0b2a8"/><ellipse cx="-20" cy="8" rx="7" ry="6" fill="#cbd0c8"/>' +
  '<ellipse cx="3" cy="9" rx="11" ry="10" fill="#dbe7f6" stroke="#a9c3df"/><ellipse cx="3" cy="8" rx="7" ry="6" fill="#bfd2e6"/>' +
  '<path d="m14-23 8 37" stroke="#b08b5c" stroke-width="3" stroke-linecap="round"/><path d="m16 12 12-2 4 13-20 3z" fill="#e8d6a8" stroke="#bba578"/>' +
  '<path d="m27-25 4 33" stroke="#9fb4c9" stroke-width="3" stroke-linecap="round"/><ellipse cx="31" cy="10" rx="6" ry="4" fill="#e6ecf2" stroke="#adbfcf"/>';

type Duty = { names: string[]; day: string; set: boolean; readOnly?: boolean };

const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const shorten = (value: string, chars: number) => {
  const letters = Array.from(value);
  return letters.length <= chars ? value : letters.slice(0, Math.max(1, chars - 1)).join('') + '…';
};

// The wide room's original 180° transform uses this height to keep the names upright.
export function dutyCard(x: number, y: number, width: number, duty: Duty, maxRows = 3) {
  const columns = width >= 128 ? 2 : 1, slots = columns * maxRows;
  const count = duty.names.length;
  const labels = duty.names.slice(0, count > slots ? Math.max(1, slots - 1) : slots);
  const rest = count - labels.length;
  if (rest && slots > 1) labels.push('+' + rest + ' 人');
  const height = 44 + 21 * Math.max(1, Math.ceil(labels.length / columns));
  const available = (width - 12 - (columns - 1) * 4) / columns;
  const hint = duty.readOnly ? '查看今日名单' : '打开本周值日表';
  let svg = '<g class="wall-board duty-board" role="button" tabindex="0" aria-label="今日值日，' + hint + '"' +
    (duty.readOnly ? '' : ' data-sact="duty-open"') + ' transform="translate(' + x + ' ' + y + ')">' +
    '<title>' + hint + '</title><rect width="' + width + '" height="' + height + '" rx="6" fill="#fff" stroke="#b3c6bd"/>' +
    '<rect width="' + width + '" height="4" rx="2" fill="#198877"/>' +
    '<text x="8" y="23" font-size="12" font-weight="700" fill="#263b32">今日值日</text>';
  if (width >= 100) svg += '<text x="' + (width - 7) + '" y="23" text-anchor="end" font-size="11" fill="#536358">' + escape(duty.day) + '</text>';
  if (!count) svg += '<text x="' + width / 2 + '" y="49" text-anchor="middle" font-size="11" fill="#46554d">' +
    (duty.readOnly || duty.set ? '今日未安排' : '点此排班') + '</text>';
  labels.forEach((name, i) => {
    const left = 6 + (i % columns) * (available + 4), top = 33 + Math.floor(i / columns) * 21;
    const suffix = rest && slots === 1 ? ' +' + rest : '';
    const maxChars = Math.max(2, Math.floor((available - 5 - suffix.length * 7) / 11.5));
    svg += '<g><title>' + escape(name) + '</title><rect x="' + left + '" y="' + top + '" width="' + available +
      '" height="18" rx="8" fill="' + (i === 0 ? '#dbf2e9' : '#f1f3ef') + '"/><text x="' + (left + available / 2) +
      '" y="' + (top + 13) + '" text-anchor="middle" font-size="11.5" font-weight="' + (i === 0 ? 700 : 550) +
      '" fill="#263b32">' + escape(shorten(name, maxChars) + suffix) + '</text></g>';
  });
  return svg + '</g>';
}

function corner(name: string, art: string, x: number, y: number, flipped: boolean, scale = 1) {
  return '<g data-room-corner="' + name + '" transform="translate(' + x + ' ' + y + ')' +
    (flipped ? ' rotate(180)' : '') + ' scale(' + scale + ')">' + art +
    '<text x="0" y="41" text-anchor="middle" fill="#666154" stroke="#faf7ea" stroke-width="3" paint-order="stroke" font-size="13" font-weight="600">' + name + '</text></g>';
}

export function compactRoomCorners(l: { WT: number; gx0: number; flip: boolean; duty?: Duty }, top: number, span: number) {
  const x = (l.WT + l.gx0) / 2;
  const book = Math.min(170, span * .25);
  const cleaningY = Math.max(book + 88, Math.min(370, span * .64));
  if (!l.duty) return corner('图书角', library, x, top + book, l.flip) + corner('卫生角', cleaning, x, top + cleaningY, l.flip);
  const short = span < 220, width = Math.min(150, l.gx0 - l.WT - 12), rows = short ? 1 : 3;
  const columns = width >= 128 ? 2 : 1;
  const height = 44 + 21 * Math.min(rows, Math.max(1, Math.ceil(l.duty.names.length / columns)));
  const center = top + (short ? span * .48 : cleaningY);
  const signY = center + (short ? 34 : 48);
  return corner('图书角', library, x, top + (short ? span * .14 : book), l.flip, short ? .65 : 1) +
    corner('卫生角', cleaning, x, center, l.flip, short ? .65 : 1) +
    '<g transform="translate(' + x + ' ' + (signY + height / 2) + ')' + (l.flip ? ' rotate(180)' : '') + '">' +
    dutyCard(-width / 2, -height / 2, width, l.duty, rows) + '</g>';
}
