// Run against a built desktop renderer and worker with an isolated, temporary teacher profile.
import { openPage, sidebarLink } from './fixtures/workstation-navigation.mjs';
import assert from "node:assert/strict";
import { copyFile, mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { launchDesktop, closeDesktop } from "./fixtures/desktop-session.mjs";

const root = resolve(import.meta.dirname, "..");
const data = await mkdtemp(join(tmpdir(), "cm-original-practice-"));
const evidence = process.env.CLASSMEMO_PRACTICE_EVIDENCE || data;
await mkdir(evidence, {recursive: true});
const range = {
  stage: "小学", grade: "四年级", subject: "科学", edition: "校本专题", volume: "专题",
  chapter: "记录雨量", syllabus: "观测、比较数据", knowledgePoints: ["观测", "比较数据"],
};
// Published IDs from the three-question edition before packVersion was stored.
const rainId = "ws_8a638704ea73e3c95bbffb818b9f59f1424535b2c40201f678e4b16e412f58f4";
const oldIds = [
  "ws_5ab4a2f2bac14e948a6637fc2013991ab7e4e0c28d6510eddaa7de989256f20a",
  "ws_291c5974cac6c4aaa143a8004dc3883263850f37b2e05aa0bb4e90e5d8bec3c9",
  "ws_c2fcacd391fac58999763e935ac62e46cdd4306155b01e0b9a27c6a440dc6c58",
];
const teacherText = "写出本班雨量记录表的表头。";
const snapshots = [
  ["两个同样的直筒量杯，一个放在空地，一个放在屋檐下接滴水。哪个更适合测降雨量？", "空地上的量杯。"],
  ["某天雨量 12 毫米，次日 7 毫米，两天合计多少？", "19 毫米。"],
  ["为连续五天的雨量设计表头。", "示例：日期、地点、测量时段、雨量（毫米）、备注。"],
].map(([stem, answer]) => ({
  type: "short", subject: "科学", grade: "四年级", teachingRange: range, reviewed: true,
  knowledgePoints: range.knowledgePoints, source: "ClassMemo 原创练习 · 记录雨量", stem, answer,
}));
const oldPaperId = crypto.randomUUID();
const value = {...range, type: "practice", title: "本班观测练习", packId: "primary-water",
  source: snapshots[0].source, questionIds: oldIds, attachmentIds: [], answerIds: []};
const put = (kind, id, data) => ({method: "entity.put", params: {kind, id, data, expectedRevision: 0}});
const seed = [
  ...snapshots.map((q, i) => put("question", oldIds[i], i === 2 ? {...q, stem: teacherText} : q)),
  put("workstation", rainId, {namespace: "teacher-workbench-v3", collection: "teachingResources", key: "primary-water", value}),
  put("paper", oldPaperId, {title: "更新前归档卷", subject: "科学", items: [{questionId: oldIds[2], question: snapshots[2], points: 5}]}),
];

let app, server, page;
async function boot() {
  ({application: app, displayServer: server} = await launchDesktop(root, data));
  await app.evaluate(({session}) => session.defaultSession.webRequest.onBeforeRequest(
    {urls: ["http://*/*", "https://*/*"]}, (_request, done) => done({cancel: true})));
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
}
async function openResources() {
  await sidebarLink(page, 'qbank').waitFor();
  const mask = page.locator('#drawerHost .mask[data-act="drawer-close"]');
  if (await mask.isVisible()) await mask.evaluate(el => el.click());
  await openPage(page, 'resources');
  await page.getByRole("heading", {name: "学科资源中心"}).waitFor();
}
const get = id => page.evaluate(id => window.classmemo.request("entity.get", {id}), id);
const byTitle = title => page.locator(".resource-row").filter({has: page.getByText(title, {exact: true})});
const list = kind => page.evaluate(kind => window.classmemo.request("entity.list", {kind, limit: 100}), kind);
async function verifyRain() {
  const {data: {value}} = await get(rainId);
  assert.equal(value.packVersion, 2);
  assert.equal(value.title, "本班观测练习");
  assert.equal(new Set(value.questionIds).size, 5);
  assert.deepEqual(value.questionIds.slice(0, 3), oldIds);
  assert.equal((await get(oldIds[2])).data.stem, teacherText);
  assert.deepEqual((await get(oldPaperId)).data.items[0].question, snapshots[2]);
}
try {
  await boot();
  await page.locator('[data-act="w-mode"][data-m="blank"]').click();
  await page.locator("#wName").fill("练习验收");
  await page.locator("#wSub").fill("科学");
  await page.locator("#wStage").selectOption("小学");
  await page.locator("#wClass").fill("四年级一班");
  await page.locator('[data-act="w-go"]').click();
  await sidebarLink(page, 'qbank').waitFor();
  await page.evaluate(async operations => {
    await window.classmemoWorkbench.flush();
    await window.classmemo.request("entity.batch", {operations});
  }, seed);
  await openResources();
  const rain = byTitle("记录雨量");
  await rain.getByRole("button", {name: "更新本地练习包"}).click();
  await rain.getByRole("button", {name: "已入库"}).waitFor();
  await verifyRain();
  await page.getByRole("combobox", {name: "学科", exact: true}).selectOption("音乐");
  const card = page.locator(".question-card").filter({hasText: "第几拍手不相碰"});
  await card.getByRole("button", {name: "查看答案"}).click();
  assert.match(await card.locator(".question-answer").innerText(), /第三个拍点/);
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({path: join(evidence, "review-music.png")});
  await card.getByRole("button", {name: "选入题篮"}).click();
  await page.getByLabel("试卷名称").fill("节奏测验");
  await page.getByRole("button", {name: "生成试卷"}).click();
  await page.getByText("试卷已保存到组卷，所选题已入库", {exact: true}).waitFor();
  const music = byTitle("拍出节奏里的空位");
  await music.getByRole("button", {name: "安装到本机"}).click();
  await music.getByRole("button", {name: "已入库"}).waitFor();
  const saved = (await list("paper")).items.find(p => p.data.title === "节奏测验").data.items[0];
  assert.equal(saved.question.type, "single");
  assert.equal(saved.question.answer, "C");
  assert.equal(saved.question.options[2], "第 3 拍");
  assert.equal(saved.question.difficulty, "easy");
  assert.deepEqual(saved.question.knowledgePoints, ["休止与拍点"]);
  const resources = await page.evaluate(() => window.classmemo.request("entity.list", {
    kind: "workstation", filters: {collection: "teachingResources"}, limit: 100,
  }));
  const musicIds = resources.items.find(r => r.data.key === "primary-beat-messages").data.value.questionIds;
  assert.equal(musicIds.length, 4);
  assert.equal(saved.questionId, musicIds[0]);
  assert.equal((await list("question")).total, 9);
  const pdfPath = join(data, "rhythm-sheet.pdf");
  await app.evaluate(({dialog}, filePath) => { dialog.showSaveDialog = async () => ({canceled: false, filePath}); }, pdfPath);
  await music.getByRole("button", {name: "导出练习 PDF"}).click();
  let bytes;
  for (let attempt = 0; attempt < 60 && !bytes; attempt++) {
    bytes = await readFile(pdfPath).catch(() => undefined);
    if (!bytes) await new Promise(done => setTimeout(done, 100));
  }
  assert(bytes?.length);
  const pdf = await getDocument({data: new Uint8Array(bytes)}).promise;
  const pages = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const sheet = await pdf.getPage(n);
    pages.push((await sheet.getTextContent()).items.map(item => item.str).join("").normalize("NFKC").replace(/\s/g, ""));
  }
  await pdf.destroy();
  if (evidence !== data) await copyFile(pdfPath, join(evidence, "rhythm-sheet.pdf"));
  assert.match(pages[0], /C\.第3拍/);
  assert(!pages[0].includes("参考答案与解析"));
  assert.match(pages.slice(1).join(""), /参考答案与解析.*休止与拍点/);
  await closeDesktop(app, server);
  app = undefined;
  await boot();
  await openResources();
  await byTitle("拍出节奏里的空位").getByRole("button", {name: "已入库"}).waitFor();
  await page.getByRole("combobox", {name: "学科", exact: true}).selectOption("科学");
  await byTitle("记录雨量").getByRole("button", {name: "已入库"}).waitFor();
  await verifyRain();
  assert.equal((await list("question")).total, 9);
  console.log("PASS offline upgrade from 3 to 5, teacher edits and historical snapshot, native single-choice paper and four-question installation without duplicates, PDF choices and answers, offline cold restart.");
} finally {
  await closeDesktop(app, server);
  await rm(data, {recursive: true, force: true});
}
