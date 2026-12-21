import { contextBridge, ipcRenderer } from 'electron';
import type { ClassroomPresentationBridge, ClassroomSnapshot } from '@classmemo/shared';

const presentation: ClassroomPresentationBridge = {
  subscribe(listener) {
    const callback = (_event: Electron.IpcRendererEvent, snapshot: ClassroomSnapshot) => listener(snapshot);
    ipcRenderer.on('classmemo:classroom-snapshot', callback);
    ipcRenderer.send('classmemo:classroom-initial');
    return () => { ipcRenderer.removeListener('classmemo:classroom-snapshot', callback); };
  },
};
contextBridge.exposeInMainWorld('classmemoPresentation', presentation);

// The presentation can change its own window mode without a teacher bridge.
// Bind the fixed control here to keep the public snapshot bridge read-only.
let full = false;
function showFullscreenControl() {
  const button = document.getElementById('projection-fullscreen');
  if (button) {
    button.hidden = false;
    button.textContent = full ? '退出全屏' : '全屏显示';
    button.title = full ? '退出全屏 (Esc)' : '全屏显示当前内容 (F11)';
  }
}
ipcRenderer.on('classmemo:classroom-fullscreen', (_event, active) => {
  full = active === true;
  showFullscreenControl();
});
window.addEventListener('DOMContentLoaded', () => {
  showFullscreenControl();
  const setFull = (enabled: boolean) => ipcRenderer.send('classmemo:classroom-fullscreen-request', enabled);
  document.getElementById('projection-fullscreen')?.addEventListener('click', () => setFull(!full));
  window.addEventListener('keydown', event => {
    if (full && event.key === 'Escape' && !event.repeat) {
      event.preventDefault();
      setFull(false);
    }
  });
}, { once: true });

// Only the isolated preload can report the actual public placeholder. No extra
// methods are exposed to the presentation or to the sandboxed interactive page.
window.addEventListener('DOMContentLoaded',()=>{
  const root = document.getElementById('presentation')!;
  let pending=false, last='';
  const position = () => {
    pending=false;
    const slot = root.querySelector<HTMLElement>('[data-activity-slot]');
    if (!slot) {last='';return;}
    const bounds=slot.getBoundingClientRect();
    const top=Math.max(0,bounds.top);
    const bottom=Math.min(root.querySelector('.projection-tools')?.getBoundingClientRect().top ?? innerHeight, innerHeight, bounds.bottom);
    const next={
      id:slot.dataset.activitySlot,x:bounds.left,y:top,width:bounds.width,height:bottom-top,
      drawing:!!root.querySelector('.slide-ink.active'),
    };
    const key=JSON.stringify(next);
    if (key===last) return;
    last=key;
    if (!next.drawing) slot.querySelector('img')?.remove();
    ipcRenderer.send('classmemo:activity-position',next);
  };
  const schedule = () => { if (!pending) { pending=true;requestAnimationFrame(position); } };
  new MutationObserver(schedule).observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:['class','hidden']});
  new ResizeObserver(schedule).observe(root);
  window.addEventListener('resize',schedule);
  window.addEventListener('scroll',schedule,{passive:true});
  ipcRenderer.on('classmemo:activity-still',(_e,id,image)=>{
    const slot = root.querySelector<HTMLElement>('[data-activity-slot]');
    if (!slot || slot.dataset.activitySlot!==id || !root.querySelector('.slide-ink.active')) return;
    const img=document.createElement('img');
    img.alt='互动页批注底图'; img.src=image;
    slot.replaceChildren(img);
  });
  schedule();
},{once:true});
