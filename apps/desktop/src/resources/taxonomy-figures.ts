import type { TaxonomyQuestion } from "@classmemo/shared";
import { bridge } from "../api";

const tags = new Set("svg line text circle rect path polygon ellipse defs marker g".split(" "));
const attributes = new Set(("xmlns viewBox fill stroke stroke-width stroke-linecap x y x1 x2 y1 y2 stroke-linejoin " +
  "font-family font-weight font-size text-anchor cx cy r fill-opacity width height rx ry d points stroke-dasharray " +
  "marker-end id markerWidth markerHeight refX refY orient transform").split(" "));

export function figureImage(svg: string) {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement;
  if (root.localName !== "svg" || doc.doctype || doc.querySelector("parsererror")) throw Error("配图格式暂不支持。");
  for (const el of [root, ...root.querySelectorAll("*")]) {
    if (el.namespaceURI !== "http://www.w3.org/2000/svg" || !tags.has(el.localName)) throw Error("配图含不支持的绘图元素。");
    for (const a of el.attributes) {
      if (!attributes.has(a.name) || (a.name !== "xmlns" && /[:\\]/.test(a.value)) ||
          (/url\s*\(/i.test(a.value) && !/^url\(#[\w-]+\)$/.test(a.value))) throw Error("配图含不支持的绘图属性。");
    }
  }
  const values = root.getAttribute("viewBox")?.trim().split(/[ ,]+/).map(Number);
  if (!values || values.length !== 4 || values.some(v => !Number.isFinite(v)) ||
      values[2] < 1 || values[3] < 1 || values[2] > 6000 || values[3] > 6000) throw Error("配图尺寸无效。");
  root.setAttribute("width", String(values[2]));
  root.setAttribute("height", String(values[3]));
  return { src: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(root)),
    width: values[2], height: values[3] };
}

export async function saveFigures(question: TaxonomyQuestion): Promise<string[]> {
  const panels = await Promise.all(question.figures.map(async figure => {
    const { src, width, height } = figureImage(figure.svg), image = new Image();
    image.src = src;
    await image.decode();
    const scale = Math.min(3, (question.figures.length === 1 ? 800 : 550) / width, 650 / height);
    return { label: figure.label, image, width: Math.ceil(width * scale), height: Math.ceil(height * scale) };
  }));
  const columns = panels.length > 1 ? 2 : 1;
  const cellWidth = Math.max(...panels.map(p => p.width)) + 24;
  const rowHeights = Array.from({ length: Math.ceil(panels.length / columns) }, (_, i) =>
    Math.max(...panels.slice(i * columns, (i + 1) * columns).map(p => p.height)) + 48);
  const canvas = document.createElement("canvas");
  canvas.width = cellWidth * columns;
  canvas.height = rowHeights.reduce((sum, h) => sum + h, 0);
  const context = canvas.getContext("2d");
  if (!context) throw Error("无法保存题目配图。");
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#171b20";
  context.font = "16px sans-serif";
  let top = 0;
  panels.forEach((panel, i) => {
    const left = (i % columns) * cellWidth + 12;
    context.fillText(panel.label, left, top + 22);
    context.drawImage(panel.image, left, top + 32, panel.width, panel.height);
    if (i % columns === columns - 1) top += rowHeights[Math.floor(i / columns)];
  });
  const file = await bridge().importImage(canvas.toDataURL("image/png"), question.id + ".png");
  return [file.id];
}

export function copyTaxonomyQuestion(question: TaxonomyQuestion, source: string) {
  const options = question.options?.map((text, i) => String.fromCharCode(65 + i) + ". " + text) || [];
  const body = [question.stem, ...options, "参考答案：" + question.answer, "解析：" + question.explanation].join("\n");
  const escape = (text: string) => text.replace(/[<>&"]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);
  const graphs = question.figures.map(f =>
    '<figure><img alt="' + escape(f.label) + '" src="' + escape(figureImage(f.svg).src) + '"><figcaption>' + escape(f.label) + '</figcaption></figure>',
  ).join("");
  function write(event: ClipboardEvent) {
    if (!event.clipboardData) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", [body, graphs ? "附图见题源链接。" : "", source].filter(Boolean).join("\n\n"));
    event.clipboardData.setData("text/html", '<div>' + escape(body).replaceAll("\n", "<br>") + graphs +
      '<p>' + escape(source).replaceAll("\n", "<br>") + '</p></div>');
  }
  document.addEventListener("copy", write, { once: true });
  try {
    if (!document.execCommand("copy")) throw Error("未能写入剪贴板。");
  } finally { document.removeEventListener("copy", write); }
}
