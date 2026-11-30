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

function corner(name: string, art: string, x: number, y: number, rotated: boolean, duty: boolean) {
  const facing = rotated ? ' rotate(180)' : '';
  return '<g data-room-corner="' + name + '" transform="translate(' + x + ' ' + y + ')' + facing + '"' +
    (duty ? ' class="duty-board" data-sact="duty-open"' : '') + '>' + art +
    '<text x="0" y="41" text-anchor="middle" fill="#666154" stroke="#faf7ea" stroke-width="3" paint-order="stroke" font-size="13" font-weight="600">' + name + '</text></g>';
}

export function roomCorners(x: number, bookY: number, cleaningY: number, rotated = false, duty = false) {
  return corner('图书角', library, x, bookY, rotated, false) + corner('卫生角', cleaning, x, cleaningY, rotated, duty);
}

export function compactRoomCorners(l: { WT: number; gx0: number; flip: boolean; duty?: unknown }, top: number, span: number) {
  const book = Math.min(170, span * .25);
  const cleaning = Math.max(book + 88, Math.min(370, span * .64));
  return roomCorners((l.WT + l.gx0) / 2, top + book, top + cleaning, l.flip, !!l.duty);
}
