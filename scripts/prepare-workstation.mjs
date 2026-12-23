import { createHash } from 'node:crypto';
import { readFile, mkdir, rm, writeFile } from 'node:fs/promises';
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
function replaceSection(input, start, end, value = '') {
  const from = input.indexOf(start), to = input.indexOf(end, from + start.length);
  if (from === -1 || from !== input.lastIndexOf(start) || to === -1) throw new Error('Unexpected workbench section: ' + start);
  return input.slice(0, from) + value + input.slice(to);
}

// The desktop mounts its SQLite adapter before boot. Omit browser storage,
// migration and portable restore handlers from the generated script entirely.
script = replaceSection(script, 'var STORE_KEY = ', '/* ---------- 工具 ---------- */');
script = replaceSection(script, '/* ---------- 存储（禁用 localStorage', 'var S = null;');
// Use the same destination name in exam creation, import and AI hints.
script = script.replaceAll('「成绩录入', '「考试与成绩');
script = replaceUnique(script, 'var saveTimer = null;', 'var save, load;');
script = replaceSection(script, 'function save(now) {', '/* ---------- 常量 ---------- */');
script = replaceUnique(script, 'lastBackup: 0, onboarded: false', 'onboarded: false');
script = replaceSection(script, 'function migrate(s) {', '/* ---------- 示例数据：初二数学');
script = replaceSection(script, '/* ---------- 从 v1.1（单个班主任班）迁移', '/* ---------- 示例数据：初二（3）班');
script = replaceUnique(script, '；v1.1 数据迁移', '');
script = replaceSection(script, '/* ---------- 题目图片：存在浏览器的 IndexedDB', '  url: function (id) { return id ? IMG.cache',
  'var IMG = {\n  cache: {},\n');
script = replaceSection(script, '  // 备份：只带上还在用的图片', '};\n/* 图片压缩');
script = replaceUnique(script, '数据只保存在这台电脑的浏览器里</span><button data-act="backup">备份</button>',
  '教学数据已保存在本机</span><button data-act="cm-data">备份</button>');
// Keep the reset panel and its confirmation actions. The desktop renders the
// backup, restore and example-management controls above it.
script = replaceSection(script, '    var size = 0; try { size = (Store.get(STORE_KEY)',
  '\'<div class="panel set-sec"><div class="panel-title">重新开始', '    h += ');
script = replaceUnique(script, '以下操作会覆盖当前数据，建议先导出备份', '以下操作会覆盖当前数据，建议先导出完整备份');
script = replaceUnique(script, '删除前可以先到 设置 → 数据与备份 导出一份备份。', '删除前可先到「设置 → 数据与关于 → 数据与备份」导出完整备份。');
script = replaceSection(script, "UI.act['backup'] = function () {", "UI.act['load-demo'] = function () {");
script = replaceSection(script, '    \'<div class="w-restore">', '\n');
script = replaceSection(script, '  if (S.from) {', "}\nwindow.addEventListener('hashchange'");
script = replaceUnique(script, '  // 题目图片在 IndexedDB 里，异步读出来；读完如果正停在题目相关的页面，刷新一下\n', '');
// Omit the browser workbench's whole-desktop sharing shortcut before boot.
// Native fullscreen changes still need the existing resize and hover-card cleanup.
script = replaceUnique(script, ` +
      '<button class="btn btn-light btn-sm fs-global" data-act="fullscreen" id="fsBtn"></button>'`, '');
script = replaceUnique(script, '    updateFsBtn();\n', '');
script = replaceSection(script, '/* 全屏：整个工作台', "['fullscreenchange', 'webkitfullscreenchange']");
script = replaceUnique(script, 'updateFsBtn(); UI.hideCard();', 'UI.hideCard();');
// Changing the system preference takes effect in a live classroom, including a roll call in flight.
script = replaceUnique(script, "var REDUCED = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;",
  "var motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');\nvar REDUCED = motionPreference.matches;\nmotionPreference.addEventListener('change', function(e) { REDUCED = e.matches; });");
script = replaceUnique(script, 'var cand = i < steps - 1 ?', 'if (REDUCED) steps = i + 1;\n    var cand = i < steps - 1 ?');
script = replaceUnique(script, "ICON.print + '打印</button><button class=\"btn btn-sm btn-light\" data-act=\"qp-pub\"",
  "ICON.print + '打印与导出</button><button class=\"btn btn-sm btn-light\" data-act=\"qp-pub\"");
// Optional student profile fields stay unrecorded until a teacher supplies them. Demo
// records have explicit values of their own. Preserve those and all saved profiles.
script = replaceUnique(script, 'function rosterParse(text) {', `function knownStudentGender(value) {
  var key = String(value || '').trim().toLowerCase();
  if (['女', '女生', 'f', 'female'].includes(key)) return 'F';
  if (['男', '男生', 'm', 'male'].includes(key)) return 'M';
  return '';
}
function studentGenderLabel(value) {
  var gender = knownStudentGender(value);
  return gender === 'F' ? '女' : gender === 'M' ? '男' : '';
}
function studentGenderSummary(students) {
  var counts = { M: 0, F: 0, '': 0 };
  students.forEach(function (student) { counts[knownStudentGender(student.gender)]++; });
  return counts.M + counts.F ? '（男 ' + counts.M + '，女 ' + counts.F + (counts[''] ? '，性别未登记 ' + counts[''] : '') + '）' : '';
}
function rosterParse(text) {`);
script = replaceUnique(script, "name: '', gender: 'M', no: nextNoIn(c0)", "name: '', gender: '', no: nextNoIn(c0)");
script = replaceUnique(script, "d.gender !== 'F' ? 'on' : ''", "knownStudentGender(d.gender) === 'M' ? 'on' : ''");
script = replaceUnique(script, "d.gender === 'F' ? 'on' : ''", "knownStudentGender(d.gender) === 'F' ? 'on' : ''");
script = replaceUnique(script, 'data-g="F">女生</button></div>', 'data-g="F">女生</button><button type="button" class="\' + (!knownStudentGender(d.gender) ? \'on\' : \'\') + \'" data-act="f-gender" data-g="">未填写</button></div>');
script = replaceUnique(script, 'id="fFam">', `id="fFam"><option value="">未填写</option>' +
      (d.family && !FAMILY_TYPES.includes(d.family) ? '<option value="cm-original" selected>' + esc(typeof d.family === 'string' ? d.family : d.family.type || '已记录') + '</option>' : '') + '`);
script = replaceUnique(script, "(d.family || '双亲家庭') === t", "d.family === t");
script = replaceUnique(script, "d.family = $('#fFam').value;", "if ($('#fFam').value !== 'cm-original') d.family = $('#fFam').value;");
script = replaceUnique(script, "gender: gi >= 0 && /女/.test(r[gi] || '') ? 'F' : 'M'", "gender: knownStudentGender(r[gi])");
script = replaceUnique(script, "gender: /女|f/i.test(g('gender')) ? 'F' : 'M'", "gender: knownStudentGender(g('gender'))");
script = replaceUnique(script, "(fm ? '其他' : '双亲家庭')", "(fm ? '其他' : '')");
script = script.replaceAll("no: '', gender: 'M'", "no: '', gender: ''");
script = replaceUnique(script, String.raw`return /^\d+$|^[男女]$/.test(x);`, String.raw`return /^\d+$/.test(x) || !!knownStudentGender(x);`);
script = replaceUnique(script, "else if (/^[男女]$/.test(x)) p.gender = x === '女' ? 'F' : 'M';", "else if (knownStudentGender(x)) p.gender = knownStudentGender(x);");
// CSV uses an empty cell. Visible identity fields use an empty-state marker or omit the segment.
script = replaceUnique(script, "s.no, s.name, s.gender === 'F' ? '女' : '男',", "s.no, s.name, studentGenderLabel(s.gender),");
for (const variable of ['s', 'st']) {
  script = script.replaceAll("'；性别：' + (" + variable + ".gender === 'F' ? '女' : '男')",
    "(studentGenderLabel(" + variable + ".gender) ? '；性别：' + studentGenderLabel(" + variable + ".gender) : '')");
  script = script.replaceAll("' · ' + (" + variable + ".gender === 'F' ? '女' : '男')",
    "(studentGenderLabel(" + variable + ".gender) ? ' · ' + studentGenderLabel(" + variable + ".gender) : '')");
  script = script.replaceAll("(" + variable + ".gender === 'F' ? '女' : '男')", "(studentGenderLabel(" + variable + ".gender) || '—')");
}
script = script.replaceAll("' · ' + (st.gender === 'F' ? '女生' : '男生')",
  "(studentGenderLabel(st.gender) ? ' · ' + studentGenderLabel(st.gender) + '生' : '')");
script = script.replaceAll(/, boys = (?:c\.students|list)\.filter\(function \(s\) \{ return s\.gender !== 'F'; \}\)\.length/g, '');
script = script.replaceAll("' 人（男 ' + boys + '，女 ' + (n - boys) + '）", "' 人' + studentGenderSummary(c.students) + '");
// These forms reject an empty date or silently replace it with today when saved.
script = script.replace(/type="date" id="(?:exDate|pgDate|mvDate|hwDate|recDate|qpPubD)"/g, '$& required');
script = replaceUnique(script, 'data-chg="qp-date" style=', 'required data-chg="qp-date" style=');
// The teacher agenda renders its own rail section. Avoid scanning two weeks of
// lessons and constructing a second timetable when attendance or homework changes.
const oldRailStart = script.indexOf('  var d = new Date(), st = S.settings, wk = weekNo(), c = curCls();');
const classSections = script.indexOf('  if (c && isHr(c.id)) h += hrRailAtt(c)');
if (oldRailStart < 0 || classSections <= oldRailStart) throw new Error('Cannot locate the original teacher agenda.');
script = replaceUnique(script, script.slice(oldRailStart, classSections), "  var c = curCls(), h = '';\n");
// The classroom uses the same direct homework marks and multi-select roster as the assignments page.
const homeworkDockStart = script.indexOf('    var h = curHw(c), list = hwOf(c.id);');
const homeworkDockEnd = script.indexOf("  } else if (Cls.mode === 'seat') {", homeworkDockStart);
if (homeworkDockStart < 0 || homeworkDockEnd <= homeworkDockStart) throw Error('Cannot locate the classroom homework toolbar.');
script = replaceUnique(script, script.slice(homeworkDockStart, homeworkDockEnd), '    sub = UI.cmHomeworkDock(c);\n');
const homeworkClickStart = script.indexOf("  if (Cls.mode === 'hw') {\n    var h = curHw(c);");
const homeworkClickEnd = script.indexOf('  openStudent(sid, Cls.mode', homeworkClickStart);
if (homeworkClickStart < 0 || homeworkClickEnd <= homeworkClickStart) throw Error('Cannot locate the homework seat action.');
script = replaceUnique(script, script.slice(homeworkClickStart, homeworkClickEnd), '');
script = replaceUnique(script, '  if (!st) { if (c) openStudentForm(null, { cid: c.id, seat: key }); return; }',
  "  if (Cls.mode === 'hw') { if (st) UI.cmMarkHomeworkSeat(c, sid); return; }\n  if (!st) { if (c) openStudentForm(null, { cid: c.id, seat: key }); return; }");
script = replaceUnique(script, 'data-act="cls-mode" data-mode="hw">去检查',
  `data-act="cm-hw-check-assignment" data-mode="hw" data-id="' + esc(hw.id) + '">去检查`);
// In grade mode the seat already describes the selected exam. Its general
// profile hover card uses the latest exam, which may be a different result.
script = replaceUnique(script, "    if (el.classList.contains('teacher')) UI.showCard(teacherCardHTML(), el);",
  "    if (Cls.mode === 'grade' && el.matches('.seat[data-sid]')) return;\n    if (el.classList.contains('teacher')) UI.showCard(teacherCardHTML(), el);");
script = replaceUnique(script, "  openStudent(sid, Cls.mode === 'grade' ? 'scores' : 'overview');",
  "  if (Cls.mode === 'grade' && UI.cmShowsObservations()) { UI.act['cm-praise'](seatEl); return; }\n  openStudent(sid, Cls.mode === 'grade' ? 'scores' : 'overview');");
script = replaceUnique(script, "  if (mode === 'hw') h = curHw(c);",
  "  var noted = mode === 'points' && !UI.cmUsingPointTools() ? UI.cmRecordedToday(c) : null;\n  if (mode === 'hw') h = curHw(c);");
script = replaceUnique(script, "if (mode === 'points') { var p = pointsOf(st.id);",
  "if (noted) { if (noted.has(st.id)) { o.badge = '今天已记'; o.badgeTone = 'light'; } } else if (mode === 'points') { var p = pointsOf(st.id);");
script = replaceUnique(script, "if (Cls.mode === 'points') { if (PB.on) { pbToggle(st.id); return; } openPointPop(st, ev.clientX, ev.clientY); return; }",
  "if (Cls.mode === 'points') { if (!UI.cmUsingPointTools()) UI.act['cm-praise'](seatEl); else if (PB.on) pbToggle(st.id); else openPointPop(st, ev.clientX, ev.clientY); return; }");
script = replaceUnique(script, "    sub = ptSubbar(c);", "    sub = UI.cmFeedbackDock(c);");
// The teacher-only grade view reuses upstream ranking and exam selection.
script = replaceUnique(script, "mode = Cls.mode, ri = null, pri = null, h = null, cn = 0, rk = 'crank', hr =", "mode = Cls.mode, h = null, hr =");
script = replaceUnique(script, "  if (mode === 'grade') { var ex = curGradeExam(c); if (ex) { var gr = gradeRank(c, ex); ri = gr; cn = gr.n; rk = gr.key; pri = gr.prev; } }",
  "  var grades = mode === 'grade' ? UI.cmGradeSeats(c) : null;");
const gradeBadges = script.match(/^    if \(mode === 'grade' && ri\) \{[\s\S]*?^    }(?=\n    if \(mode === 'seat')/m)?.[0];
const gradeDock = script.match(/^    var exs = gradeExams\(c\)\.slice\(\)\.reverse\(\);[\s\S]*?^    }(?=\n  }\n  d\.innerHTML)/m)?.[0];
if (!gradeBadges?.includes('o.tint = CH.SEQ') || !gradeDock?.includes('legend-ramp')) throw Error('Cannot locate classroom grade seats and toolbar.');
script = replaceUnique(script, gradeBadges, '    if (grades) o.grade = grades[st.id];');
script = replaceUnique(script, gradeDock, '    sub = UI.cmGradeDock(c);');
// Keep explicit attendance marks readable in the original seats, student profile and CSV.
script = replaceUnique(script, 'var ATT = { leave:', "var ATT = { present: { t: '出勤', tone: 'green' }, leave:");
script = replaceUnique(script,
  "if (at) { o.chip = ATT[at].t; o.chipTone = ATT[at].tone; if (at !== 'late') cls.push('ghost'); }",
  "if (at && (at !== 'present' || mode === 'att')) { o.chip = ATT[at].t; o.chipTone = ATT[at].tone; if (at === 'leave' || at === 'absent') cls.push('ghost'); }");
script = replaceUnique(script, "a ? ATT[a].t : '在校'", "a ? ATT[a].t : '待点名'");
script = replaceUnique(script, "a === 'late' ? 'var(--blue)' : 'var(--green)'", "a === 'late' ? 'var(--blue)' : a === 'present' ? 'var(--green)' : 'var(--ink2)'");
script = replaceUnique(script, '<span class="muted">在校</span>', '<span class="muted">待点名</span>');
script = replaceUnique(script, "var mk = todayStr().slice(0, 7), n = { leave:", "var mk = todayStr().slice(0, 7), n = { present: 0, leave:");
script = replaceUnique(script, "n.leave + n.absent + n.late === 0 ? '全勤' : (n.leave + n.absent) + '<small>天未到</small>'",
  "n.leave + n.absent + n.late + n.present === 0 ? '暂无记录' : (n.present + n.late) + '<small>天实到</small>'");
script = replaceUnique(script, "if (v) n[v]++; return v ? ATT[v].t : '';", "if (n[v] !== undefined) n[v]++; return v ? ATT[v].t : '未登记';");
script = script.replaceAll('var v = S.attendance[k][st.id];', 'var v = attOf(k)[st.id];')
  .replaceAll('var v = S.attendance[k][sid];', 'var v = attOf(k)[sid];').replaceAll('var v = S.attendance[k][s.id];', 'var v = attOf(k)[s.id];')
  .replace('function (k) { return S.attendance[k][st.id]; }', 'function (k) { return attOf(k)[st.id]; }')
  .replace('var day = S.attendance[ds]; Object.keys(day)', 'var day = attOf(ds); Object.keys(day)');
script = replaceUnique(script, 'return k.indexOf(ym) === 0;', 'return k.indexOf(ym) === 0 && c.students.some(function (s) { return attOf(k, c.id)[s.id]; });');
script = replaceUnique(script, 'delete S.attendance[k][st.id];', 'delete S.attendance[k][st.id]; delete S.attendanceByClass?.[k]?.[c.id]?.[st.id];');
script = replaceUnique(script, 'delete S.ctt[c.id]; delete S.duty[c.id];', 'Object.values(S.attendanceByClass || {}).forEach(function (sheets) { delete sheets[c.id]; }); delete S.ctt[c.id]; delete S.duty[c.id];');
script = replaceUnique(script, '    from.students.splice(from.students.indexOf(old), 1);', '    if (from !== to) UI.cmKeepAttendanceBeforeTransfer(d.id, from.id);\n    from.students.splice(from.students.indexOf(old), 1);');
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
// Paginate the already sorted roster, including the homeroom's all-subject
// ranking. Search, class totals, selection and CSV export keep the full list.
script = replaceUnique(script, 'function hrStuTable(c, list) {', `function cmRosterPage(list) {
  var page = UI.cmPaginate('students', list, 100, [Stu.cid, Stu.q, Stu.sort, Stu.dir]);
  if (list.length <= 100) page.footer = '';
  return page;
}
function hrStuTable(c, list) {`);
for (const [list, iteration] of [
  ['r.list', 'r.list.forEach(function (s) {\n    var x = r.info[s.id];'],
  ['list', 'list.forEach(function (s) {\n    var x = ri && ri.m[s.id], ch = x && pri'],
]) script = replaceUnique(script, iteration, 'var rosterPage = cmRosterPage(' + list + ');\n  ' +
  iteration.replace(list + '.forEach', 'rosterPage.rows.forEach'));
script = replaceUnique(script, "$('#stuTbl').innerHTML = h + '</tbody></table>';", "$('#stuTbl').innerHTML = h + '</tbody></table>' + rosterPage.footer;");
const rosterEnd = "return h + '</tbody></table>';\n}\n\n/* =========================================================\n   班级管理";
script = replaceUnique(script, rosterEnd, rosterEnd.replace("'</tbody></table>';", "'</tbody></table>' + rosterPage.footer;"));
// Preserve ordered question crops and separate answer crops through the original editor, paper snapshots and print menu.
script = replaceUnique(script, "  if (q.from) o.from = q.from;", `  for (const key of ['extraFigureKeys', 'answerFigureKeys']) {
    if (Array.isArray(q[key]) && q[key].length) o[key] = q[key].filter(k => typeof k === 'string');
  }
  if (q.from) o.from = q.from;`);
script = replaceUnique(script, "function qImgHTML(q) { if (!q.img) return ''; var u = IMG.url(q.img);",
  `function cmImageKeys(q, answers) {
    var privateKeys = Array.isArray(q.answerFigureKeys) ? q.answerFigureKeys : [];
    var keys = answers ? privateKeys : [q.img].concat(q.extraFigureKeys || []).filter(k => !privateKeys.includes(k));
    return Array.from(new Set(keys.filter(Boolean)));
  }
  function cmQuestionImages(q, answers) {
    return cmImageKeys(q, answers).map(k => cmSingleImage(k, answers)).join('');
  }
  function qImgHTML(q) { return cmQuestionImages(q, false); }
  function cmSingleImage(key, answers) { var u = esc(IMG.url(key));`);
script = replaceUnique(script, `alt="题图">' : '<div class="q-img miss">`, `alt="' + (answers ? '参考答案图' : '题图') + '">' : '<div class="q-img miss">`);
script = replaceUnique(script, "function qAnsHTML(q) {", "function qAnsHTML(q) { return cmAnswerText(q) + cmQuestionImages(q, true); }\nfunction cmAnswerText(q) {");
script = replaceUnique(script, `function pImg(q) { var u = IMG.url(q.img); return u ? '<img src="' + u + '">' : ''; }`,
  "function pImg(q) { return cmQuestionImages(q, false); }");
script = replaceUnique(script, 'return isObj(q) && mathPlain(q.ans).length <= 12;', 'return !cmImageKeys(q, true).length && isObj(q) && mathPlain(q.ans).length <= 12;');
script = replaceUnique(script, `mathHTML(x.q.ana) + '</div>' : '') + '</div>'; });`, `mathHTML(x.q.ana) + '</div>' : '') + cmQuestionImages(x.q, true) + '</div>'; });`);
script = replaceUnique(script,
  `(q.img ? '<div class="qe-img">' + qImgHTML(q) + '<button class="btn btn-xs btn-light" data-act="qe-img-del">' + ICON.trash + '去掉图片</button></div>' : '')`,
  'cmEditImages(q, false)');
script = replaceUnique(script, "  el.innerHTML = h;\n  mxPrevAll(el);\n}\nUI.act['qe-type']", `  if (cmImageChoice(q)) h += '<div class="field"><label for="cmChoiceKey">正确选项</label><input class="inp" id="cmChoiceKey" data-inp="qe-f" data-k="ans" value="' + esc(q.ans) + '" placeholder="如 B 或 AC"></div>';
  if (cmImageKeys(q, true).length) h += '<div class="field"><label>参考答案图</label>' + cmEditImages(q, true) + '</div>';
  el.innerHTML = h;
  mxPrevAll(el);
}
UI.act['qe-type']`);
script = replaceUnique(script, "UI.act['qe-img-del'] = function () { QE.q.img = ''; renderQE(); };",
  `function cmImageChoice(q) {
    return (q.type === 'choice' || q.type === 'multi') && cmImageKeys(q, false).length > 0 && !q.opts.some(o => String(o).trim());
  }
  function cmEditImages(q, answers) {
    return cmImageKeys(q, answers).map((key, i) => '<div class="qe-img">' + cmSingleImage(key, answers)
      + '<button type="button" class="btn btn-xs btn-light" data-act="qe-img-del" data-i="' + i + '" data-part="' + (answers ? 'answer' : 'question')
      + '" aria-label="移除' + (answers ? '答案图' : '题图') + ' ' + (i + 1) + '">' + ICON.trash + '移除</button></div>').join('');
  }
  UI.act['qe-img-del'] = function (el) {
    var answers = el.dataset.part === 'answer', keys = cmImageKeys(QE.q, answers);
    keys.splice(Number(el.dataset.i), 1);
    if (answers) QE.q.answerFigureKeys = keys;
    else { QE.q.img = keys.shift() || ''; QE.q.extraFigureKeys = keys; }
    renderQE();
  };`);
script = replaceUnique(script, 'if (q.opts.filter(Boolean).length < 2)', 'if (!cmImageChoice(q) && q.opts.filter(Boolean).length < 2)');
script = replaceUnique(script, 'if (q.opts.some(function (o) { return !o; }))', 'if (!cmImageChoice(q) && q.opts.some(function (o) { return !o; }))');
const usePrimaryImage = 'if (q.img) u[q.img] = 1;';
const collectAllImages = 'cmImageKeys(q, false).concat(cmImageKeys(q, true)).forEach(k => { u[k] = 1; });';
script = replaceUnique(script, `S.qb.forEach(function (q) { ${usePrimaryImage} }); S.papers.forEach(function (p) { p.items.forEach(function (q) { ${usePrimaryImage} }); });`,
  `S.qb.forEach(function (q) { ${collectAllImages} }); S.papers.forEach(function (p) { p.items.forEach(function (q) { ${collectAllImages} }); });`);
script = replaceUnique(script, '文件只在这台电脑的浏览器里读取，不会上传。Word 里的自动编号、上下标和公式（MathType、Word 自带公式）会转成文字，题目里的配图会挂到对应的题上；有文字的 PDF 直接读；扫描件和照片要用能看图的 AI 识别。Excel 第一行写表头：题型、题干、选项A…选项D、答案、解析、知识点、难度、分值。',
  '扫描卷、照片或跨页题可在「识题与校对」中截题。已有 JSON 或 CSV 题库请选择「导入已有题库」。Excel 用第一行标明题干、选项、答案等列名。');
// Keep the import table compact while allowing the teacher to read a complete question before importing.
script = replaceUnique(script,
  `<div class="qi-stem' + (MX.has(q.stem) ? ' qi-stem-mx' : '') + '">' + (MX.has(q.stem) ? mathHTML(q.stem) : esc(qShort(q, 70))) + '</div>`,
  `' + UI.cmImportQuestion(q) + '`);
script = replaceUnique(script, "全选这 ' + Math.min(list.length, QB.n)", "全选本页 ' + cmPage.rows.length");
script = replaceUnique(script, `class="qw-rk num">' + (k + 1)`, `class="qw-rk num">' + (cmPage.offset + k + 1)`);
// Only the seeded utilities are still needed by the old teaching pages. The
// desktop classroom is drawn in the native TS modules.
const artwork = script.match(/var ART = \(function \(\) \{[\s\S]*?\n\}\)\(\);/)?.[0];
const palette = artwork?.match(/  var GROUPS = \[[\s\S]*?\n  \];/)?.[0];
const utilities = artwork?.match(/  function hash\(str\)[\s\S]*?  function groupColor\(i\)[^\n]+/)?.[0];
if (!artwork || !palette || !utilities) throw Error('Cannot isolate the workbench group colours and seeded utilities.');
script = replaceUnique(script, artwork, `var ART = (function () {
${palette}
${utilities}
return { groupColor: groupColor, hash: hash, rng: rng };
})();`);
// Clear both sides in the confirmed deletion transaction. Neither cancellation
// nor deleting a paper should alter an existing student's recorded score.
script = replaceUnique(script, 'S.exams = S.exams.filter(function (e) { return e.id !== ex.id; }); Sc.exam = null;',
  "S.papers.forEach(function (p) { if (p.pub.exam === ex.id) p.pub.exam = ''; }); S.exams = S.exams.filter(function (e) { return e.id !== ex.id; }); Sc.exam = null;");
script = replaceUnique(script, 'S.papers = S.papers.filter(function (x) { return x !== p; }); S.marks =',
  'S.exams.forEach(function (ex) { if (ex.paper === p.id) delete ex.paper; }); S.papers = S.papers.filter(function (x) { return x !== p; }); S.marks =');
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
script = replaceUnique(script, '(gs.some(Boolean) ?', '(QM.unk.some(function (u) { return !!u.manualPick && u.manualPick === u.pick; }) ?');
script = replaceUnique(script, '都按建议对应</button>', '确认手动选择的答卷</button>');
// A sequence-based guess is only a suggestion. Bulk confirmation applies explicit choices.
script = replaceUnique(script, "if (!sid) return; qmApply(p, m, u.res, sid); (u.imgs || [])",
  "if (!sid || sid !== u.manualPick || !qmApply(p, m, u.res, sid)) return; (u.imgs || [])");
script = replaceUnique(script, "\n  qmApply(p, m, u.res, sid); (u.imgs || [])",
  "\n  if (!qmApply(p, m, u.res, sid)) { UI.toast('没有可写入该学生的答卷分数'); return; } (u.imgs || [])");
script = replaceUnique(script, '已保存，其他同学已按学号重新入座', '已保存桌椅排列');
for (const expression of ['Math.floor(+p[1] / (lay.per || 1))', "Math.floor(+k.split('-')[1] / lay.per)"]) {
  const column = expression.includes('split') ? "+k.split('-')[1]" : '+p[1]';
  const row = expression.includes('split') ? "+k.split('-')[0]" : '+p[0]';
  script = replaceUnique(script, expression, '(lay.deskIndex ? lay.deskIndex(' + column + ',' + row + ') : ' + expression + ')');
}
script = replaceUnique(script, '>回答得好 +1</button>', '>记录回答表现</button>');
script = replaceUnique(script, 'title="让 AI 写一段生日祝福"', 'title="制作生日贺卡"');
// A partially checked roster cannot yet report that everyone has submitted.
script = replaceUnique(script, String.raw`: '\n全部已交';`,
  String.raw`: (none.length ? '' : c.students.length ? '\n全部已交' : '\n班级还没有学生');`);
script = replaceUnique(script, "document.execCommand('copy'); UI.toast('已复制');", "if (!document.execCommand('copy')) throw Error('copy failed'); UI.toast('已复制');");
// Both the ordinary and homeroom boards retain their countdown and visual completion.
script = replaceUnique(script, "Cls.timer = null; beep(); UI.toast('时间到！');", "Cls.timer = null; UI.toast('时间到！');");
for (const nextLine of ['var cl = c ? currentLesson(c.id)', 'var now = classNow(c.id)']) {
  const tail = "' };\n  }\n  " + nextLine;
  script = replaceUnique(script, "screenBottom: '时间到会有提示音" + tail, "screenBottom: '时间到将显示提醒" + tail);
}
// The delayed upstream autofocus must not take the focus back from an action the user just selected.
script = replaceUnique(script, 'if (f && !o.noFocus) setTimeout(function () { f.focus(); }, 30);',
  'if (f && !o.noFocus) setTimeout(function () { if (f.isConnected && (document.activeElement === document.body || document.activeElement === host.querySelector(".modal"))) f.focus(); }, 30);');
// Assignments confirmed by the teacher must also refer to a student in the mark sheet's class.
script = replaceUnique(script, 's = sid ? stuById(sid) : qmMatch(c, res.no, res.name)',
  's = sid ? (c && c.students.find(function (student) { return student.id === sid; })) : qmMatch(c, res.no, res.name)');
// Render the active request after its abort controller is ready, so the first click can stop it.
script = replaceUnique(script, "c.msgs.push(bot);\n  renderThread($('#main'));\n  AIP.busy = true; AIP.ctrl = new AbortController();",
  "c.msgs.push(bot);\n  AIP.busy = true; AIP.ctrl = new AbortController();\n  renderThread($('#main'));");
// A reply can be saved once. Removing its comment from the student profile allows it to be saved again.
const savedReply = "function savedReply(student, reply) { return !!student && !!reply.commentId && student.comments.some(function (comment) { return comment.id === reply.commentId; }); }\n";
script = replaceUnique(script, "function renderThread(main) {", savedReply + "function renderThread(main) {");
script = replaceUnique(script, `data-act="msg-save-cmt" data-i="' + i + '">' + ICON.check + '保存为评语</button>`, `data-act="msg-save-cmt" data-i="' + i + '"' + (savedReply(stuById(c.sid),m) ? ' disabled' : '') + '>' + ICON.check + (savedReply(stuById(c.sid),m) ? '已保存为评语' : '保存为评语') + '</button>`);
script = replaceUnique(script,
  "s.comments.push({ id: uid('c'), text: c.msgs[+el.getAttribute('data-i')].content.trim(), date: todayStr(), src: 'AI' });",
  "var reply = c.msgs[+el.getAttribute('data-i')]; if (savedReply(s, reply)) return; reply.commentId = uid('c'); s.comments.push({ id: reply.commentId, text: reply.content.trim(), date: todayStr(), src: 'AI' }); el.disabled = true; el.textContent = '已保存为评语';");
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
const notice = `/* Derived from cyberdaddyleo/workstation-teacher @ ${metadata.commit}.\n * Copyright (c) 2026 赛博老爸. Noncommercial license: third_party/workstation-teacher/LICENSE.\n * Original source preserved; this generated copy defers boot, separates CSS/JS and exposes classroom artwork and teacher-control hooks.\n */\n`;
// Use the workbench paper color for UI surfaces. Drawings and printed documents keep their own colors.
// The vendor also uses .sel as a question-card state. Restrict its standalone
// field selectors to actual selects while preserving their original specificity.
const desktopCss = replaceSection(css, '/* 全屏按钮：固定在窗口最右上角 */', '.app.with-rail .rail { padding-top: 56px; }');
const themedCss = replaceSection(desktopCss, '/* 升级提示 */', '/* 「教师班主任工作台」8 个字')
  .replace(/(background(?:-color)?:\s*)#fff(?:fff)?(?=\s*[;}])/gi, '$1var(--panel)')
  .replace(/(^|[\s,])\.sel\b/g, '$1:where(select).sel');
for (const [color, token] of [['#dcebfd', 'high'], ['#eef5fe', 'above'], ['#fdf3df', 'below'], ['#fdecea', 'low']]) {
  script = replaceUnique(script, "return 'background:" + color + "';", "return 'background:var(--heat-" + token + "," + color + ")';");
}
script = replaceUnique(script, `<div class="brand-name">教师班主任工作台</div><div class="brand-sub">' + esc(brandSub()) + '</div>`, '<div class="brand-name">ClassMemo</div>');
// ClassMemo supplies its own About screen. Keep upstream attribution in the
// source header and the notices distributed alongside the application.
const oldAbout = script.match(/^  } else if \(SetP\.sec === 'about'\) \{[\s\S]*?^  }(?=\n  el\.innerHTML = h;)/m)?.[0];
if (!oldAbout?.includes('class="dev-info"')) throw Error('Cannot locate the original About screen.');
script = replaceUnique(script, oldAbout, '  }');
script = replaceUnique(script, "var DEV_MAIL = 'cyberdaddyleo@outlook.com';\n", '');
for (const footer of [
  '<div class="sign">Developed by @赛博老爸</div>',
  '<div class="sign" style="padding-top:28px">Developed by @赛博老爸</div>',
  '<div class="foot">Developed by @赛博老爸</div>',
]) script = replaceUnique(script, footer, '');
// The shell and refreshSide both draw this profile. Keep its name available when
// the icon rail hides the visible label, including immediately after a rename.
// The ClassMemo mark is static. Updating classroom data or a teacher profile must keep its SVG mounted.
script = replaceUnique(script, "    var bm = $('.brand-mark'); if (bm) bm.outerHTML = brandMark();\n", '');
const oldProfile = `<div class="me-name">' + esc(t.name) + '</div><div class="me-sub">' + esc(meSub()) + '</div></div>`;
const profile = `<div id="cm-profile-name" class="me-name">' + esc(t.name) + '</div><span id="cm-profile-action" hidden>个人资料</span></div>`;
for (const end of ['</button>', "';"]) script = replaceUnique(script, oldProfile + end, profile + end);
script = replaceUnique(script, '<button class="me" data-act="go"', '<button class="me" aria-labelledby="cm-profile-name cm-profile-action" title="个人资料" data-act="go"');
script = replaceUnique(script, "S.settings.stage = stg; S.settings.periods = periodsPreset(stg);",
  "S.settings.stage = stg; S.settings.periods = periodsPreset(stg); S.settings.grade = $('#welcome')?.dataset.grade || '';");
// The welcome screen preserves class order when a teacher selects a different homeroom.
script = replaceUnique(script, "if ($('#wHr').checked) S.settings.hr = S.classes[0].id;",
  "if ($('#wHr').checked) S.settings.hr = S.classes[Math.max(0, names.indexOf($('#wHomeroom')?.value))].id;");
// Align outdated upstream AI / settings terminology, macOS shortcut hints, and modal UX polish.
script = script
  .replaceAll('设置 → AI 接口', '设置 → 模型与语音')
  .replaceAll('设置 → 成绩线与科目', '设置 → 班主任')
  .replaceAll('未配置 AI 接口 · 生成时可复制提示词', '未配置模型 · 生成时可复制提示词')
  .replaceAll('title="AI 接口设置"', 'title="模型与语音设置"')
  .replaceAll('要先配置 AI 接口', '要先配置模型服务')
  .replaceAll('先配置 AI 接口', '先配置模型服务')
  .replaceAll('配置好 AI 接口后', '配置好模型服务后')
  .replaceAll('还没配置 AI 接口，会改为复制提示词', '还没配置模型服务，会改为复制提示词')
  .replaceAll('还没有配置 AI 接口也没关系', '还没有配置模型服务也没关系')
  .replaceAll('检查 AI 接口', '检查模型设置')
  .replaceAll('配置 API，直接生成', '配置模型，直接生成')
  .replaceAll('配置 API，直接识别', '配置模型，直接识别')
  .replaceAll('「识图模型」', '「视觉识别模型」')
  .replaceAll('换一个识图模型试试', '换一个视觉识别模型试试')
  .replaceAll('检查一下识图模型', '检查一下视觉识别模型');
// Platform-aware keyboard shortcut hints (⌘ on macOS, Ctrl elsewhere).
script = replaceUnique(script, 'var REDUCED =', "var IS_MAC = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');\nvar PASTE_KEY = IS_MAC ? '⌘V' : 'Ctrl+V';\nvar REDUCED =");
script = replaceUnique(script, '改好了按「插入」（Ctrl + Enter）。', "改好了按「插入」（' + (IS_MAC ? '⌘ + Enter' : 'Ctrl + Enter') + '）。");
script = script.replaceAll('<span class="kbd">Ctrl</span> + <span class="kbd">V</span>', "' + (IS_MAC ? '<span class=\"kbd\">⌘</span> + <span class=\"kbd\">V</span>' : '<span class=\"kbd\">Ctrl</span> + <span class=\"kbd\">V</span>') + '");
script = replaceUnique(script, '截图后直接在这里 Ctrl+V 粘贴', "截图后直接在这里 ' + PASTE_KEY + ' 粘贴");
script = replaceUnique(script, '也可以 Ctrl+V 粘贴截图', "也可以 ' + PASTE_KEY + ' 粘贴截图");
script = replaceUnique(script, '截图可以 Ctrl+V 粘贴', "截图可以 ' + PASTE_KEY + ' 粘贴");
// Compact timetable slot editor modal (avoid half-empty wide modal).
script = replaceUnique(script, "body: body, wide: true, noFocus: true,\n    foot: '<button class=\"btn btn-light\" data-act=\"modal-close\">取消</button><button class=\"btn btn-dark\" data-act=\"tt-save\">保存</button>'",
  "body: body, noFocus: true,\n    foot: '<button class=\"btn btn-light\" data-act=\"modal-close\">取消</button><button class=\"btn btn-dark\" data-act=\"tt-save\">保存</button>'");
// Disable child "mark missing" option in grade import modal when "record to homework" is unchecked.
script = replaceUnique(script,
  `<label class="chk" style="margin-top:6px;font-size:12.5px"><input type="checkbox" data-chg="qm-imp" data-k="miss" checked> 没有答卷的同学记为「未交」</label>`,
  `<label class="chk' + (toHw ? '' : ' cm-qm-sub-disabled') + '" id="qmImpMissWrap" style="margin-top:6px;font-size:12.5px"><input type="checkbox" id="qmImpMiss" data-chg="qm-imp" data-k="miss" checked' + (toHw ? '' : ' disabled') + '> 没有答卷的同学记为「未交」</label>`);
script = replaceUnique(script,
  "UI.chg['qm-imp'] = function (el) { QM.imp[el.getAttribute('data-k')] = el.checked; };",
  "UI.chg['qm-imp'] = function (el) { var k = el.getAttribute('data-k'); QM.imp[k] = el.checked; if (k === 'hw') { var m = $('#qmImpMiss'), w = $('#qmImpMissWrap'); if (m) m.disabled = !el.checked; if (w) w.classList.toggle('cm-qm-sub-disabled', !el.checked); } };");
// Avoid duplicate "复制提示词" + "生成（复制提示词）" buttons in AI template modal when no model is configured.
script = replaceUnique(script,
  `foot: '<button class="btn btn-light" data-act="tpl-copy" data-tpl="' + tpl.id + '">' + ICON.copy + '复制提示词</button><button class="btn btn-dark" data-act="tpl-go" data-tpl="' + tpl.id + '"' + (ok ? '' : ' title="还没配置模型服务，会改为复制提示词"') + '>' + ICON.spark + (ok ? '开始生成' : '生成（复制提示词）') + '</button>',`,
  `foot: ok ? '<button class="btn btn-light" data-act="tpl-copy" data-tpl="' + tpl.id + '">' + ICON.copy + '复制提示词</button><button class="btn btn-dark" data-act="tpl-go" data-tpl="' + tpl.id + '">' + ICON.spark + '开始生成</button>' : '<button class="btn btn-light" data-act="modal-close">取消</button><button class="btn btn-dark" data-act="tpl-copy" data-tpl="' + tpl.id + '">' + ICON.copy + '复制提示词</button>',`);
// Keep age badge, class rank, and attendance summary clean without orphan wraps.
script = replaceUnique(script, "(nextAge ? ' · ' + nextAge + ' 岁' : '')", "(nextAge ? ' · <span style=\"white-space:nowrap\">' + nextAge + ' 岁</span>' : '')");
script = replaceUnique(script, 'placeholder="在全部班级里搜姓名、学号、标签"', 'placeholder="搜姓名、学号、标签"');
script = replaceUnique(script, "' · 班内第 ' + mine.crank + ' 名'", "' · <span style=\"white-space:nowrap\">班内第 ' + mine.crank + ' 名</span>'");
script = replaceUnique(script, "'班级第 ' + cur.rank + ' 名 '", "'<span style=\"white-space:nowrap\">班级第 ' + cur.rank + ' 名</span> '");
script = replaceUnique(script, "'班内第 ' + cur.crank + ' 名 '", "'<span style=\"white-space:nowrap\">班内第 ' + cur.crank + ' 名</span> '");
script = replaceUnique(script,
  `</div><div class="d muted">请假 ' + n.leave + ' · 缺勤 ' + n.absent + ' · 迟到 ' + n.late + '</div></div>'`,
  `</div><div class="d muted">' + (n.leave + n.absent + n.late + n.present === 0 ? '本月尚无考勤登记' : '请假 ' + n.leave + ' · 缺勤 ' + n.absent + ' · 迟到 ' + n.late) + '</div></div>'`);
// Collapse optional secondary homeroom fields (contacts + long textareas) inside student form while keeping core fields visible.
script = replaceUnique(script,
  "    pf(0) + pf(1) +\n    '<div class=\"field\"><label>家庭备注</label><textarea class=\"ta\" id=\"fFamNote\" maxlength=\"500\" placeholder=\"家庭氛围、监护人、沟通习惯等\">' + esc(d.familyNote || '') + '</textarea></div>' +\n    '<div class=\"field\"><label>学习情况</label><textarea class=\"ta\" id=\"fStudy\" maxlength=\"500\" placeholder=\"学习习惯、优势和薄弱学科、课堂表现\">' + esc(d.study || '') + '</textarea></div>' +\n    '<div class=\"row2\"><div class=\"field\"><label>性格与特长</label><textarea class=\"ta\" id=\"fPers\" maxlength=\"300\">' + esc(d.personality || '') + '</textarea></div>' +\n    '<div class=\"field\"><label>健康情况</label><textarea class=\"ta\" id=\"fHealth\" maxlength=\"300\" placeholder=\"过敏、视力、病史、体育课注意事项\">' + esc(d.health || '') + '</textarea></div></div>' +",
  "    '<details class=\"cm-hr-extra\"' + ((d.parents && d.parents.length) || d.familyNote || d.study || d.personality || d.health ? ' open' : '') + '><summary>联系人与详细成长档案（选填）</summary>' +\n    pf(0) + pf(1) +\n    '<div class=\"field\"><label>家庭备注</label><textarea class=\"ta\" id=\"fFamNote\" maxlength=\"500\" placeholder=\"家庭氛围、监护人、沟通习惯等\">' + esc(d.familyNote || '') + '</textarea></div>' +\n    '<div class=\"field\"><label>学习情况</label><textarea class=\"ta\" id=\"fStudy\" maxlength=\"500\" placeholder=\"学习习惯、优势和薄弱学科、课堂表现\">' + esc(d.study || '') + '</textarea></div>' +\n    '<div class=\"row2\"><div class=\"field\"><label>性格与特长</label><textarea class=\"ta\" id=\"fPers\" maxlength=\"300\">' + esc(d.personality || '') + '</textarea></div>' +\n    '<div class=\"field\"><label>健康情况</label><textarea class=\"ta\" id=\"fHealth\" maxlength=\"300\" placeholder=\"过敏、视力、病史、体育课注意事项\">' + esc(d.health || '') + '</textarea></div></div></details>' +");
// Explicit aria-labels on standalone settings controls without adjacent <label>.
script = replaceUnique(script, 'data-chg="set-hr">', 'data-chg="set-hr" aria-label="班主任班">');
script = replaceUnique(script, 'data-path="hrNote"', 'data-path="hrNote" aria-label="黑板今日事项"');
script = replaceUnique(script, 'id="newSubFull" value="100"', 'id="newSubFull" value="100" aria-label="新增科目满分"');
script = replaceUnique(script, 'id="newRsD" value="1"', 'id="newRsD" value="1" aria-label="点评默认分值"');
script = replaceUnique(script, 'id="fTagNew" placeholder="+ 自定义"', 'id="fTagNew" placeholder="+ 自定义" aria-label="自定义学生标签"');
const assets = resolve(root, 'apps/desktop/public/workstation');
await mkdir(assets, { recursive: true });
// Remove the obsolete generated file from incremental builds as well as new installations.
await rm(resolve(assets, 'room-art.js'), { force: true });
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
