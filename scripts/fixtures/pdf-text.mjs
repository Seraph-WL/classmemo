// Subset fonts in Chromium printToPDF can map identical CJK glyphs to earlier
// code points in Kangxi Radicals (U+2F00..2FD5, folded by NFKC) or CJK Radicals
// Supplement (U+2E80..2EFF, e.g. ⻢ U+2EE2 for 马 U+9A6C in Linux Noto Sans CJK,
// which NFKC does not fold). Normalize both before asserting printed PDF text.
const CJK_RADICAL_SUPPLEMENT = {
  '\u2E9F': '母',
  '\u2EA0': '民',
  '\u2EA7': '牛',
  '\u2EC5': '见',
  '\u2EC9': '贝',
  '\u2ECB': '车',
  '\u2ED1': '長',
  '\u2ED3': '长',
  '\u2ED4': '门',
  '\u2ED8': '青',
  '\u2ED9': '韦',
  '\u2EDA': '页',
  '\u2EDB': '风',
  '\u2EDC': '飞',
  '\u2EDD': '食',
  '\u2EE2': '马',
  '\u2EE3': '骨',
  '\u2EE4': '鬼',
  '\u2EE5': '鱼',
  '\u2EE6': '鸟',
  '\u2EE7': '卤',
  '\u2EE8': '麦',
  '\u2EE9': '黄',
  '\u2EEA': '黾',
  '\u2EEB': '齐',
  '\u2EEC': '齊',
  '\u2EED': '歯',
  '\u2EEE': '齿',
  '\u2EEF': '竜',
  '\u2EF0': '龙',
  '\u2EF1': '龜',
  '\u2EF2': '亀',
  '\u2EF3': '龟',
};

const SUPPLEMENT_RE = new RegExp(`[${Object.keys(CJK_RADICAL_SUPPLEMENT).join('')}]`, 'g');

export function normalizePdfText(value) {
  return String(value)
    .normalize('NFKC')
    .replace(SUPPLEMENT_RE, ch => CJK_RADICAL_SUPPLEMENT[ch])
    .replaceAll(/\s/g, '');
}
