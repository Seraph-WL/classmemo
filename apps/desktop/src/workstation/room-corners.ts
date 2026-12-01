type Duty = { names: string[]; day: string; set: boolean; readOnly?: boolean };

const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const shorten = (value: string, chars: number) => {
  const letters = Array.from(value);
  return letters.length <= chars ? value : letters.slice(0, Math.max(1, chars - 1)).join('') + '…';
};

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
    '<title>' + escape(duty.names.length ? '今日值日 · ' + duty.names.join('、') : hint) + '</title><rect width="' + width + '" height="' + height + '" rx="3" fill="#e2c8a4" stroke="#9d8971"/>' +
    '<rect x="3" y="3" width="' + (width - 6) + '" height="' + (height - 6) + '" rx="2" fill="#fffaf0" stroke="#cfbda5"/>' +
    '<path d="M8 28h' + (width - 16) + '" stroke="#9bad96" stroke-width="1.2"/>' +
    '<text x="8" y="23" font-size="12" font-weight="700" fill="#263b32">今日值日</text>';
  if (width >= 100) svg += '<text x="' + (width - 7) + '" y="23" text-anchor="end" font-size="11" fill="#536358">' + escape(duty.day) + '</text>';
  if (!count) svg += '<text x="' + width / 2 + '" y="49" text-anchor="middle" font-size="11" fill="#46554d">' +
    (duty.readOnly || duty.set ? '今日未安排' : '点此排班') + '</text>';
  labels.forEach((name, i) => {
    const left = 6 + (i % columns) * (available + 4), top = 33 + Math.floor(i / columns) * 21;
    const suffix = rest && slots === 1 ? ' +' + rest : '';
    const maxChars = Math.max(2, Math.floor((available - 5 - suffix.length * 7) / 11.5));
    svg += '<g><title>' + escape(name) + '</title><rect x="' + left + '" y="' + top + '" width="' + available +
      '" height="18" rx="3" fill="' + (i === 0 ? '#deeadb' : '#f4eee2') + '"/><text x="' + (left + available / 2) +
      '" y="' + (top + 13) + '" text-anchor="middle" font-size="11.5" font-weight="' + (i === 0 ? 700 : 550) +
      '" fill="#263b32">' + escape(shorten(name, maxChars) + suffix) + '</text></g>';
  });
  return svg + '</g>';
}
