import { bridge, errorMessage } from "./api";
import { mountWorkstation, type WorkstationRuntime } from "./workstation/runtime";
import { createToolsController, mountTools } from "./workstation/tools";
import "./workstation/integration.css";
import "./workstation/classroom.css";
import "./select";
import "./date-picker.css";
import "./workstation/interaction.css";
import "./workstation/overview.css";

function loadUpstream() {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    // Relative to index.html for both Vite dev and packaged file:// renderers.
    script.src = new URL("./workstation/upstream.js", document.baseURI).href;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("工作台资源没有载入，请重新安装或重新构建应用。"));
    document.head.append(script);
  });
}
const startup = document.createElement("div");
startup.className = "classmemo-startup";
startup.innerHTML = '<section><h1>正在打开教师工作台</h1><p>正在读取本机教学数据…</p></section>';
document.body.append(startup);
async function start() {
  const native = bridge();
  await loadUpstream();
  const controller = createToolsController();
  let runtime: WorkstationRuntime | undefined;
  mountTools(controller, async (page, classId, section) => { await runtime?.returnTo(page, classId, section); }, id => runtime?.gradedQuestions(id) ?? {}, date => runtime?.daySchedule(date) ?? []);
  runtime = await mountWorkstation(native, (request) => {
    void (runtime?.flush() || Promise.resolve()).then(() => controller.open(request)).catch((error) => {
      // The persistent sidebar retry remains available. Avoid opening an editor
      // against entities that have not reached SQLite yet.
      (window as unknown as Record<string, any>).UI.toast(`先保存当前修改再打开工具：${errorMessage(error)}`, 6000);
    });
  });
  (window as unknown as Record<string, any>).classmemoWorkbench = runtime;
  startup.remove();
}
void start().catch((error) => {
  startup.replaceChildren();
  const section = document.createElement("section");
  const heading = document.createElement("h1"); heading.textContent = "工作台暂时无法打开";
  const text = document.createElement("p"); text.textContent = errorMessage(error);
  const retry = document.createElement("button"); retry.className = "btn btn-dark"; retry.textContent = "重新载入";
  retry.onclick = () => window.location.reload();
  section.append(heading, text, retry); startup.append(section);
});
