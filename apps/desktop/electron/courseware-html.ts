import { open, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import katex from 'katex';
import { splitMath, validateDeck, type CoursewareDocument } from '@classmemo/shared';
import { activityScriptPolicy, offlineActivityFrame } from './activity-file';
import { studentFigureDataUrl } from './student-photo';

function escapeText(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function mathText(text: string) {
  return splitMath(text).map(part => part.math
    ? katex.renderToString(part.text, { displayMode: part.display, output: 'htmlAndMathml',
      trust: false, throwOnError: true, strict: 'ignore', maxExpand: 1000 })
    : escapeText(part.text)).join('');
}

let mathStyle: Promise<string> | undefined;
async function embeddedMathStyle() {
  const cssPath = require.resolve('katex/dist/katex.min.css');
  const css = await readFile(cssPath, 'utf8');
  const faces = [...css.matchAll(/src:url\((fonts\/[\w-]+\.woff2)\)[^}]+/g)];
  const embedded = await Promise.all(faces.map(async match => {
    const bytes = await readFile(join(dirname(cssPath), match[1]));
    return [match[0], `src:url(data:font/woff2;base64,${bytes.toString('base64')}) format("woff2")`] as const;
  }));
  let style = css;
  for (const [source, replacement] of embedded) style = style.replace(source, replacement);
  const license = await readFile(require.resolve('katex/LICENSE'), 'utf8');
  return '/* KaTeX\n' + license + '\n*/\n' + style;
}

const layout = `
*{box-sizing:border-box}
html{color-scheme:light}
body{margin:0;background:#e9edea;color:#22342f;font-family:"PingFang SC","Microsoft YaHei",sans-serif}
main{width:min(100%,1200px);margin:auto;padding:24px}
article{background:#fffdf8;margin:0 0 24px;padding:clamp(22px,4vw,56px);min-height:min(57vw,646px);border-radius:10px}
header{display:flex;align-items:baseline;justify-content:space-between;gap:1em;color:#526d63;font-size:14px}
header span:first-child{overflow-wrap:anywhere}header span:last-child{white-space:nowrap;font-variant-numeric:tabular-nums}
h1{white-space:pre-wrap;overflow-wrap:anywhere;font-size:clamp(26px,3.5vw,48px);line-height:1.26;margin:.55em 0 .5em;padding-bottom:.38em;border-bottom:2px solid #cad8ce}
.content{font-size:clamp(18px,2.1vw,29px);line-height:1.65;overflow-wrap:anywhere}
.copy{white-space:pre-wrap;min-width:0}.illustrated{display:grid;grid-template-columns:minmax(0,3fr) minmax(0,2fr);align-items:start;gap:4%}
.figures{display:grid;grid-template-columns:1fr;align-items:center;gap:.5em}
.figures.multiple{grid-template-columns:repeat(2,minmax(0,1fr))}.figures img{display:block;width:100%;height:auto;max-height:38vh;object-fit:contain}.figures.multiple img{max-height:19vh}
nav{display:flex;gap:1.4em;margin-top:2em}a{color:#175849;text-underline-offset:.2em}
.katex{font-size:1.06em;white-space:normal}.katex-display{overflow-x:auto;overflow-y:hidden;padding:.15em 0}
@media screen and (max-width:680px){main{padding:10px}.illustrated{display:block}.figures{margin-top:1em}}
iframe{width:100%;height:clamp(430px,62vh,690px);border:none;border-radius:12px;grid-column:1/-1}
@page{size:320mm 180mm;margin:12mm 15mm}
@media print{
  html,body,main{background:white;width:auto;margin:0;padding:0}
  article{background:white;min-height:0;padding:0;margin:0;border-radius:0;break-before:page}
  article:first-child{break-before:auto}
  header{font-size:10pt}h1{font-size:27pt;break-after:avoid}
  .content{font-size:17pt;line-height:1.55}.figures img{max-height:102mm}.figures.multiple img{max-height:49mm}
  .figures{break-inside:avoid}.katex-display{overflow:visible}
  nav{display:none}
}`;

// Write pages progressively. The HTML contains only student-visible fields and raster images.
export async function writeStudentCourseware(path: string, deck: CoursewareDocument, readFigure: (id: string) => Promise<string>) {
  validateDeck(deck);
  const livePolicy = deck.slides.some(page => page.interactiveHtml) ? "; frame-src 'self'; " + activityScriptPolicy : '';
  const hasMath = deck.slides.some(page => [page.title, page.body].some(text => splitMath(text).some(part => part.math)));
  if (hasMath && !mathStyle) {
    mathStyle = embeddedMathStyle().catch(error => { mathStyle = undefined; throw error; });
  }
  const style = hasMath ? await mathStyle : '';
  const file = await open(path, 'wx', 0o600);
  try {
    await file.writeFile(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'${livePolicy}">
<title>${escapeText(deck.title)}</title><style>${style}\n${layout}</style></head><body><main>`);
    for (const [i, slide] of deck.slides.entries()) {
      const ids = slide.figureIds || [];
      await file.writeFile(`<article id="slide-${i + 1}"><header><span>${escapeText(deck.title)}</span><span>${i + 1} / ${deck.slides.length}</span></header>
<h1>${mathText(slide.title || '无标题')}</h1><div class="content${ids.length ? ' illustrated' : ''}"><div class="copy">${mathText(slide.body)}</div>`);
      if (ids.length) {
        await file.writeFile(`<div class="figures${ids.length > 1 ? ' multiple' : ''}">`);
        for (const [j, id] of ids.entries()) {
          const source = studentFigureDataUrl(await readFigure(id));
          await file.writeFile(`<img src="${source}" alt="第 ${i + 1} 页题图 ${j + 1}">`);
        }
        await file.writeFile('</div>');
      }
      if (slide.interactiveHtml) await file.writeFile(offlineActivityFrame(slide.interactiveHtml));
      const prev = i ? `<a href="#slide-${i}">上一页</a>` : '';
      const next = i + 1 < deck.slides.length ? `<a href="#slide-${i + 2}">下一页</a>` : '';
      await file.writeFile('</div>' + (prev || next ? '<nav aria-label="幻灯片导航">' + prev + next + '</nav>' : '') + '</article>');
    }
    await file.writeFile('</main></body></html>');
  } finally { await file.close(); }
}
