import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const directory = resolve(root, 'third_party/workstation-teacher');
const source = await readFile(resolve(directory, 'index.html'), 'utf8');
const metadata = JSON.parse(await readFile(resolve(directory, 'UPSTREAM.json'), 'utf8'));
if (createHash('sha256').update(source).digest('hex') !== metadata.sha256) throw new Error('Upstream workbench source has changed. Review and update its provenance before building.');
const head = source.match(/<head>([\s\S]*?)<\/head>/i)?.[1];
const css = head?.match(/<style>([\s\S]*?)<\/style>/i)?.[1];
const bodyStart = source.indexOf('<body>') + '<body>'.length;
const scriptStart = source.indexOf('<script>', bodyStart);
const scriptEnd = source.lastIndexOf('</script>');
if (!head || !css || bodyStart < 6 || scriptStart < bodyStart || scriptEnd < scriptStart) throw new Error('Unexpected upstream HTML structure.');
const body = source.slice(bodyStart, scriptStart).trim();
const originalScript = source.slice(scriptStart + '<script>'.length, scriptEnd);
if (!/\bboot\(\);\s*$/.test(originalScript)) throw new Error('Cannot safely defer upstream boot.');
let script = originalScript.replace(/\bboot\(\);\s*$/, '// ClassMemo adapter loads SQLite and installs native bridges before calling boot.\n');
function replaceUnique(input, marker, value) {
  const first = input.indexOf(marker);
  if (first === -1 || first !== input.lastIndexOf(marker)) throw new Error(`Missing or ambiguous upstream marker: ${marker}`);
  return input.slice(0, first) + value + input.slice(first + marker.length);
}
// Each list already owns its sorting, filters and selection. Only replace its
// incremental slice with the desktop pager after the upstream filter has run.
for (const [marker, call] of [
  ["    var usedN = all.filter(", "UI.cmPaginate('qbank', list, 30, f)"],
  ["  var types = QT.filter(function (t) { return S.qb.some(", "UI.cmPaginate('qpaper', list, 40, [p.id, f])"],
  ["  h += '<div class=\"qw-items\">'", "UI.cmPaginate('qwrong', items, 12, [QW.cid, QW.pid, QW.range])"],
  ["    h += '<div class=\"panel\"><div class=\"panel-title\">调课与停课记录", "UI.cmPaginate('timetable', chg, 10, '')"],
]) {
  script = replaceUnique(script, marker, `    var cmPage = ${call};\n` + marker);
}
for (const marker of ['list.slice(0, QB.n)', 'list.slice(0, QP.bn || 40)', 'items.slice(0, QW.n)', 'chg.slice(0, TT.allChg ? 200 : 10)']) {
  script = replaceUnique(script, marker, 'cmPage.rows');
}
for (const marker of [
  `(list.length > QB.n ? '<button class="btn btn-light" style="align-self:center" data-act="qb-more">再显示 30 道（还有 ' + (list.length - QB.n) + ' 道）</button>' : '')`,
  `(list.length > (QP.bn || 40) ? '<button class="btn btn-sm btn-light" style="margin:4px auto 10px;display:flex" data-act="qp-bmore">再显示 40 道</button>' : '')`,
  `(items.length > QW.n ? '<button class="btn btn-light" style="align-self:center" data-act="qw-more">再看 12 道（共 ' + items.length + ' 道有人错）</button>' : '')`,
  `(chg.length > 10 && !TT.allChg ? '<button class="btn btn-xs btn-ghost" data-act="chg-all" style="margin-top:6px">显示全部 ' + chg.length + ' 条</button>' : '')`,
]) script = replaceUnique(script, marker, 'cmPage.footer');
script = replaceUnique(script, "全选这 ' + Math.min(list.length, QB.n)", "全选本页 ' + cmPage.rows.length");
script = replaceUnique(script, `class="qw-rk num">' + (k + 1)`, `class="qw-rk num">' + (cmPage.offset + k + 1)`);
// Route only the four classroom drawing calls. Their surrounding transforms,
// hit rectangles, z-order and event handlers still belong to the pinned scene.
for (const [wrapper, call] of [
  ['stu-in', 'studentFigure(st, color)'], ['stu-in', 'studentFront(st, color)'],
  ['t-in', 'teacherFigure(t)'], ['t-in', 'teacherBack(t)'],
]) {
  const prefix = `<g class="${wrapper}">' + `;
  script = replaceUnique(script, prefix + call, prefix + 'ART.' + call);
}
// Adapt only these checked vendor strings. Keep the pinned file byte-for-byte intact.
const narrowCorners = script.match(/    if \(zl < 130\) \{\n      \/\/ 窄布局：书架缩在左后[\s\S]*?(?=    \} else \{\n      \/\/ —— 左侧上：图书角)/)?.[0];
if (!narrowCorners) throw Error('Cannot locate the narrow classroom furniture.');
script = replaceUnique(script, narrowCorners, '    if (zl < 130 || zh < 310) {\n      s += ART.compactCorners(L, y0, zh);\n');
// Use the same legible duty sign in both widths and reserve the unused gap before the first desk.
const dutyStart = script.indexOf('    function dutyCard(x, y, w, du) {');
const dutyEnd = script.indexOf('    var gx0 = L.gx0', dutyStart);
if (dutyStart < 0 || dutyEnd < 0 || !script.slice(dutyStart, dutyEnd).includes('class="wall-board duty-board"')) throw Error('Cannot locate the classroom duty sign.');
script = replaceUnique(script, script.slice(dutyStart, dutyEnd), '    function dutyCard(x, y, w, du) { return ART.dutyCard(x, y, w, du); }\n');
script = replaceUnique(script, 'var dw = Math.min(156, zl - 112);', 'var dw = Math.min(156, zl - 66);');
// Delegate edits to existing answer keys before the vendor can recalculate grades by position.
const editKeyStart = "    if (p.items.length !== items.length) UI.toast('题数变了";
const editKeyEnd = "  } else {\n    var nb = 0; if (QK.view === 'tbl'";
const editKeyBody = script.slice(script.indexOf(editKeyStart), script.indexOf(editKeyEnd));
if (!editKeyBody.startsWith(editKeyStart) || !editKeyBody.includes('r.a.length = Math.min(')) throw new Error('Unexpected answer key edit handler.');
script = replaceUnique(script, "UI.act['qk-save'] = function ()", "UI.act['qk-save'] = function (button)");
script = replaceUnique(script, editKeyBody, '    p = UI.cmSaveEditedKey(p, title, items, QK.cids, button);\n    if (!p) return;\n');
const unknownStart = "  QM.unk.forEach(function (u) { u.pick = ''; });";
const unknownGuesses = "  var gs = QM.unk.map(function (u) { var g = qmGuess(c, u); u.pick = g ? g.s.id : ''; if (u.imgs && u.imgs[0]) u.imgs[0].guess = u.pick; return g; });";
script = replaceUnique(script, unknownStart + '\n' + unknownGuesses, '  var gs = UI.cmUnknownSuggestions(c);');
script = replaceUnique(script, 'id="qmUnk\' + k + \'"', 'id="qmUnk\' + k + \'" data-chg="cm-unknown-student" data-k="\' + k + \'"');
script = replaceUnique(script, "(g && g.s.id === s.id ? ' selected' : '')", "(u.pick === s.id ? ' selected' : '')");
script = replaceUnique(script, '(gs.some(Boolean) ?', '(QM.unk.some(function (u) { return !!u.pick; }) ?');
script = replaceUnique(script, '都按建议对应</button>', '确认已选对应</button>');
// The same seat geometry drives desks, their shadows and pointer hit areas in either viewpoint.
script = replaceUnique(script, 'var L = layout(data.rows, data.pairs,', 'var L = ART.layout(data.rows, data.pairs,');
script = replaceUnique(script, 'var SW = 292;', 'var SW = Math.min(292, Math.round(BW * .65));');
script = replaceUnique(script, "k < cols; k++) gridKeys.push(r + '-' + k)", "k < (data.rowColumns ? data.rowColumns[r] : cols); k++) gridKeys.push(r + '-' + k)");
script = replaceUnique(script, 'k = cols - 1; k >= 0; k--) rowF', 'k = (data.rowColumns ? data.rowColumns[r] : cols) - 1; k >= 0; k--) rowF');
script = replaceUnique(script, 'k < cols; k++) rowS', 'k < (data.rowColumns ? data.rowColumns[r] : cols); k++) rowS');
script = replaceUnique(script, 'x = L.seatX(+q[1]);', 'x = L.seatX(+q[1], +q[0]);');
script = replaceUnique(script, '已保存，其他同学已按学号重新入座', '已保存桌椅排列');
for (const expression of ['Math.floor(+p[1] / (lay.per || 1))', "Math.floor(+k.split('-')[1] / lay.per)"]) {
  const column = expression.includes('split') ? "+k.split('-')[1]" : '+p[1]';
  const row = expression.includes('split') ? "+k.split('-')[0]" : '+p[0]';
  script = replaceUnique(script, expression, '(lay.deskIndex ? lay.deskIndex(' + column + ',' + row + ') : ' + expression + ')');
}
script = replaceUnique(script, '>回答得好 +1</button>', '>记录回答表现</button>');
script = replaceUnique(script, 'title="让 AI 写一段生日祝福"', 'title="制作生日贺卡"');
script = replaceUnique(script, "document.execCommand('copy'); UI.toast('已复制');", "if (!document.execCommand('copy')) throw Error('copy failed'); UI.toast('已复制');");
script = replaceUnique(script, 's += board(bx + BW + 6 + 96,', 'if (!b.hideRightBoard) s += board(bx + BW + 6 + 96,');
// Both the ordinary and homeroom boards retain their countdown and visual completion.
script = replaceUnique(script, "Cls.timer = null; beep(); UI.toast('时间到！');", "Cls.timer = null; UI.toast('时间到！');");
for (const nextLine of ['var cl = c ? currentLesson(c.id)', 'var now = classNow(c.id)']) {
  const tail = "' };\n  }\n  " + nextLine;
  script = replaceUnique(script, "screenBottom: '时间到会有提示音" + tail, "screenBottom: '时间到将显示提醒" + tail);
}
// Only explicitly requested single/batch subject comments use this extension.
// Keep the base student context (and other templates using it) intact.
const subjectContext = 'function studentContext(s) {\n  var c = clsOfStu(s.id);';
script = replaceUnique(script, subjectContext, 'function subjectCommentContext(s, cls) { return studentContext(s, cls); }\nfunction studentContext(s, cls) {\n  var c = cls || clsOfStu(s.id);');
script = replaceUnique(script, "ctx: [studentContext(s)], sid: s.id, saveAs: 'comment'", "ctx: [subjectCommentContext(s)], sid: s.id, saveAs: 'comment'");
script = replaceUnique(script, "Mask.apply(studentContext(s) + '\\n【任务】\\n' + commentPrompt(v))", "Mask.apply(subjectCommentContext(s, clsById(v.cls)) + '\\n【任务】\\n' + commentPrompt(v))");
// Only subjectCommentContext passes a class object. All other vendor callers
// retain their original student-wide points aggregates.
const pointsLine = "var pts = S.points.filter(function (p) { return p.sid === s.id; });";
const summaryMarker = 'function studentContext(s, cls) {', nextMarker = 'function examContext(';
const summaryStart = script.indexOf(summaryMarker), summaryEnd = script.indexOf(nextMarker);
if (summaryStart < 0 || summaryEnd <= summaryStart || summaryStart !== script.lastIndexOf(summaryMarker) || summaryEnd !== script.lastIndexOf(nextMarker)) {
  throw new Error('Missing or ambiguous student summary boundaries.');
}
const originalSummary = script.slice(summaryStart, summaryEnd);
let scopedSummary = replaceUnique(originalSummary, pointsLine, "var pts = S.points.filter(function (p) { return p.sid === s.id && (!cls || p.cid === cls.id); });\n  var total = pts.reduce(function (sum, p) { return sum + p.d; }, 0);");
scopedSummary = replaceUnique(scopedSummary, "(pointsOf(s.id) > 0 ? '+' : '') + pointsOf(s.id)", "(total > 0 ? '+' : '') + total");
script = replaceUnique(script, originalSummary, scopedSummary);
const artworkExport = 'avatar: avatar, teacherAvatar: teacherAvatar, hash: hash, rng: rng';
script = replaceUnique(script, artworkExport, artworkExport + ', studentFigure: studentFigure, studentFront: studentFront, teacherBack: teacherBack, teacherFigure: teacherFigure');
const notice = `/* Derived from cyberdaddyleo/workstation-teacher @ ${metadata.commit}.\n * Copyright (c) 2026 赛博老爸. Noncommercial license: third_party/workstation-teacher/LICENSE.\n * Original source preserved; this generated copy defers boot, separates CSS/JS and exposes classroom artwork and teacher-control hooks.\n */\n`;
// Use the workbench paper color for UI surfaces. Drawings and printed documents keep their own colors.
const themedCss = css.replace(/(background(?:-color)?:\s*)#fff(?:fff)?(?=\s*[;}])/gi, '$1var(--panel)');
for (const [color, token] of [['#dcebfd', 'high'], ['#eef5fe', 'above'], ['#fdf3df', 'below'], ['#fdecea', 'low']]) {
  script = replaceUnique(script, "return 'background:" + color + "';", "return 'background:var(--heat-" + token + "," + color + ")';");
}
script = replaceUnique(script, '<div class="brand-name">教师班主任工作台</div>', '<div class="brand-name">ClassMemo</div>');
script = replaceUnique(script, "S.settings.stage = stg; S.settings.periods = periodsPreset(stg);",
  "S.settings.stage = stg; S.settings.periods = periodsPreset(stg); S.settings.grade = $('#welcome')?.dataset.grade || '';");
// The welcome screen preserves class order when a teacher selects a different homeroom.
script = replaceUnique(script, "if ($('#wHr').checked) S.settings.hr = S.classes[0].id;",
  "if ($('#wHr').checked) S.settings.hr = S.classes[Math.max(0, names.indexOf($('#wHomeroom')?.value))].id;");
const assets = resolve(root, 'apps/desktop/public/workstation');
// The student window can load only the stateless drawing closure. It never
// loads the teacher application's storage, event handlers or boot code.
const artStart = script.indexOf('var ART = (function () {');
const artEnd = script.indexOf('\n})();', artStart);
if (artStart < 0 || artEnd < 0 || !script.slice(artStart, artEnd).includes(artworkExport)) throw Error('Unexpected standalone classroom drawing boundary.');
const roomArt = notice + 'globalThis.ClassMemoRoomDrawing = (function () {\n' +
  script.slice(artStart, artEnd + '\n})();'.length) + '\nreturn ART;\n})();\n';
if (process.argv.includes('--print-room-art')) {
  await new Promise(done => process.stdout.write(roomArt, done));
  process.exit(0);
}
await mkdir(assets, { recursive: true });
await writeFile(resolve(assets, 'room-art.js'), roomArt);
await writeFile(resolve(assets, 'upstream.js'), notice + script);
await writeFile(resolve(assets, 'upstream.css'), notice + themedCss);
const brandIcon = await readFile(resolve(root, 'assets/brand/icon.svg'), 'utf8');
const iconLink = `<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(brandIcon)}" />`;
const policy = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: classmemo:; font-src 'self' data:; media-src 'self' classmemo: blob:; frame-src 'self' classmemo:; connect-src 'self' ws://localhost:* ws://127.0.0.1:*; object-src 'none'; base-uri 'none'; form-action 'none'";
await writeFile(resolve(root, 'apps/desktop/index.html'), `<!doctype html>
<!-- Generated by scripts/prepare-workstation.mjs from the pinned original. -->
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="theme-color" content="#f5f5f4" />
    <meta http-equiv="Content-Security-Policy" content="${policy}" />
    <title>ClassMemo</title>
    ${iconLink}
    <link rel="stylesheet" href="/workstation/upstream.css" />
  </head>
  <body>
    ${body}
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`);
console.log(`Prepared original teacher workbench ${metadata.commit.slice(0, 12)} with deferred boot.`);
