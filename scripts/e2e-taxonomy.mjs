// Opt-in live upstream smoke test. Build the desktop app and debug worker first.
import { openPage, sidebarLink } from './fixtures/workstation-navigation.mjs';
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { closeDesktop, launchDesktop } from "./fixtures/desktop-session.mjs";

const root = resolve(import.meta.dirname, ".."), folder = await mkdtemp(join(tmpdir(), "cm-taxonomy-"));
const evidence = process.env.CLASSMEMO_TAXONOMY_EVIDENCE || join(tmpdir(), "classmemo-taxonomy-proof");
await mkdir(evidence, { recursive: true });
let app, server, page;
async function boot(offline = false) {
  ({ application: app, displayServer: server } = await launchDesktop(root, folder));
  if (offline) await app.evaluate(({ session }) => session.defaultSession.webRequest.onBeforeRequest(
    { urls: ["http://*/*", "https://*/*"] }, (_request, done) => done({ cancel: true })));
  page = await app.firstWindow();
  page.setDefaultTimeout(25000);
  if (!offline) {
    await page.locator('[data-act="w-mode"][data-m="demo"]').click();
    await page.locator('[data-act="w-go"]').click();
  }
  await sidebarLink(page, 'qbank').waitFor();
  if (offline) await page.waitForTimeout(1200);
  const mask = page.locator('#drawerHost .mask[data-act="drawer-close"]');
  if (await mask.isVisible()) await mask.evaluate(el => el.click());
  await openPage(page, 'resources');
  await page.getByRole("button", { name: "浏览知识点与诊断练习" }).click();
}
const paper = async title => page.evaluate(async name =>
  (await window.classmemo.request("entity.list", { kind: "paper", query: name })).items.find(r => r.data.title === name), title);
const questionCard = () => page.locator(".taxonomy-explorer .question-card").filter({hasText:"cnm_p014_q1"});
async function chooseDiagram() {
  await page.getByRole("checkbox", { name: "查看数学全部学段" }).check();
  await page.getByLabel("查找知识点", { exact: true }).fill("cnm_p014");
  const card = questionCard();
  await card.waitFor();
  const figures = card.locator("figure img");
  assert.equal(await figures.count(), 3);
  for (const image of await figures.all()) await image.evaluate(node => node.decode());
  assert.match(await card.innerText(), /见选项图 A/);
  await card.getByRole("button", { name: "查看答案" }).click();
  assert((await card.locator(".question-answer .subtle").innerText()).trim().length > 3);
  await card.getByRole("button", { name: "选入题篮" }).click();
}
try {
  await boot();
  await page.getByRole("button", { name: "下载数学知识点与题目" }).click();
  await page.getByText(/880 个知识点.*3667 道诊断练习/).waitFor({ timeout: 160000 });
  await page.getByRole("link", { name: "题源 · xiaoyang111222" }).waitFor();
  await page.getByRole("button", { name: "检查数据更新" }).click();
  await page.getByRole("status").filter({hasText:/最新正式版|发现新版/}).waitFor({timeout:45000});
  await chooseDiagram();
  // Capture the browser's native copy event in the isolated page, leaving the user's OS clipboard intact.
  await page.evaluate(() => {
    const original = document.execCommand.bind(document);
    document.execCommand = (name, ...args) => {
      if (name !== "copy") return original(name, ...args);
      const transfer = new DataTransfer();
      document.dispatchEvent(new ClipboardEvent("copy", {bubbles:true, cancelable:true, clipboardData:transfer}));
      window.__taxonomyCopy = { text:transfer.getData("text/plain"), html:transfer.getData("text/html") };
      return true;
    };
  });
  await questionCard().getByRole("button",{name:"复制题目"}).click();
  const copied = await page.evaluate(() => window.__taxonomyCopy);
  assert.match(copied.text,/CC BY-NC 4.0/);
  assert.match(copied.html,/data:image\/svg\+xml/);
  await questionCard().scrollIntoViewIfNeeded();
  await page.screenshot({path:join(evidence,"question-figures.png")});
  await page.getByLabel("试卷名称").fill("试卷一 · 诊断图形");
  await page.getByRole("button", {name:"生成试卷"}).click();
  await page.getByText("试卷已保存到组卷，所选题已入库",{exact:true}).waitFor();
  const before = await paper("试卷一 · 诊断图形"), first = before.data.items[0];
  assert.equal(first.question.figureAttachmentIds.length,1);
  assert.equal(first.question.externalSource.recordId,"cnm_p014_q1");
  const pdfPath = join(folder, "diagram-paper.pdf");
  await app.evaluate(({dialog}, target) => { dialog.showSaveDialog = async () => ({canceled:false, filePath:target}); }, pdfPath);
  await page.evaluate(id => window.classmemo.exportPaper(id, "pdf", false), before.id);
  const pdf = await getDocument({data:new Uint8Array(await readFile(pdfPath))}).promise;
  let pdfText="", hasFigure=false;
  for (let i=1;i<=pdf.numPages;i++) {
    const sheet=await pdf.getPage(i);
    pdfText+=(await sheet.getTextContent()).items.map(x=>x.str || "").join("");
    hasFigure ||= (await sheet.getOperatorList()).fnArray.some(op=>op===OPS.paintImageXObject || op===OPS.paintInlineImageXObject);
  }
  await pdf.destroy();
  assert(hasFigure);
  assert.match(pdfText.replace(/\s/g,""),/CCBY-NC4.0/);
  assert.match(pdfText,/cn-math-taxonomy/);
  const amended = "教师改编后的题干";
  await page.evaluate(async ({ id, stem }) => {
    const q = await window.classmemo.request("entity.get", {id});
    await window.classmemo.request("entity.put", {kind:"question",id,expectedRevision:q.revision,data:{...q.data,stem}});
  },{id:first.questionId, stem:amended});
  await questionCard().getByRole("button",{name:"选入题篮"}).click();
  await page.getByLabel("试卷名称").fill("试卷二 · 教师改编");
  await page.getByRole("button", {name:"生成试卷"}).click();
  await page.getByText("试卷已保存到组卷，所选题已入库",{exact:true}).last().waitFor();
  await page.waitForFunction(async name=>(await window.classmemo.request("entity.list",{kind:"paper",query:name})).items.some(x=>x.data.title===name),"试卷二 · 教师改编");
  const next = await paper("试卷二 · 教师改编");
  assert.equal(next.data.items[0].questionId,first.questionId);
  assert.equal(next.data.items[0].question.stem,amended);
  assert.equal((await paper("试卷一 · 诊断图形")).data.items[0].question.stem,first.question.stem);
  await closeDesktop(app,server);app=undefined;server=undefined;
  await boot(true);
  await page.getByText(/880 个知识点.*3667 道诊断练习/).waitFor();
  await page.getByLabel("查找知识点",{exact:true}).fill("cnm_050");
  await page.getByRole("button",{name:"加入当前备课范围"}).click();
  await page.getByText("已载入当前备课范围",{exact:true}).waitFor();
  console.log("Real pinned mathematics, native diagrams, release check, stable teacher edits and paper snapshots, offline cold restart, and lesson scope passed.",evidence);
} finally {await closeDesktop(app,server);await rm(folder,{recursive:true,force:true});}
