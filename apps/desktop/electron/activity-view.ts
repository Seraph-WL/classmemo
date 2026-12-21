import { session, WebContentsView, type BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import { offlineActivityFrame, activityScriptPolicy } from './activity-file';

// The student document deliberately forbids frames. Give the interactive layer its
// own, non-persistent web contents, with no preload, host protocol, credentials or grants.
export class ActivityView {
  readonly id = randomUUID();
  private readonly view: WebContentsView;
  private static partition?: Electron.Session;
  private closed = false;
  private frozen = false;

  constructor(private readonly host: BrowserWindow, readonly source: string) {
    const shell = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'; frame-src 'self'; ${activityScriptPolicy}">
<title>互动课件</title><style>body{margin:0}iframe{width:100vw;height:100vh;display:block;border:none}</style></head><body>${offlineActivityFrame(source)}</body></html>`;
    if (!ActivityView.partition) {
      const isolated = session.fromPartition('classmemo-interactive', {cache:false});
      isolated.setPermissionRequestHandler((_c,_p,cb) => cb(false));
      isolated.setPermissionCheckHandler(()=>false);
      isolated.webRequest.onBeforeRequest((details,done)=>{
        done({cancel:!details.url.startsWith('data:text/html;charset=utf-8,') && details.url !== 'about:srcdoc'});
      });
      ActivityView.partition = isolated;
    }
    this.view = new WebContentsView({webPreferences:{
      session:ActivityView.partition, sandbox:true, contextIsolation:true, nodeIntegration:false,
      webSecurity:true, spellcheck:false, backgroundThrottling:true,
    }});
    this.view.setVisible(false);
    host.contentView.addChildView(this.view);
    const contents = this.view.webContents;
    contents.setWindowOpenHandler(()=>({action:'deny'}));
    contents.on('will-navigate', e=>e.preventDefault());
    contents.on('will-frame-navigate', e=>{ if (e.url !== 'about:srcdoc') e.preventDefault(); });
    contents.on('will-redirect', e=>e.preventDefault());
    contents.on('render-process-gone',()=>this.dispose());
    void contents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(shell)).catch(()=>this.dispose());
  }

  position(raw: unknown) {
    if (this.closed || this.host.isDestroyed() || !raw || typeof raw!=='object') return;
    const {id,x,y,width,height,drawing}=raw as Record<string,unknown>;
    if (id !== this.id || ![x,y,width,height].every(Number.isFinite) || typeof drawing!=='boolean') return;
    const bounds=this.host.getContentBounds();
    const left = Math.max(0, Math.round(Number(x))), top=Math.max(0,Math.round(Number(y)));
    const w=Math.min(Math.floor(Number(width)),bounds.width-left);
    const h=Math.min(Math.floor(Number(height)),bounds.height-top);
    if (w<16 || h<16) {this.view.setVisible(false);return;}
    this.view.setBounds({x:left,y:top,width:w,height:h});
    if (!drawing) {
      this.frozen=false;
      this.view.setVisible(true);
    } else if (!this.frozen) {
      this.frozen=true;
      // Freeze just this view while drawing. Never capture any part of a desktop.
      void this.view.webContents.capturePage().then(image=>{
        if (this.closed || this.host.isDestroyed() || !this.frozen) return;
        this.host.webContents.send('classmemo:activity-still',this.id,image.toDataURL());
        this.view.setVisible(false);
      }).catch(()=>{ if (!this.closed) this.view.setVisible(false); });
    }
  }

  dispose() {
    if (this.closed) return;
    this.closed=true;
    if (!this.host.isDestroyed()) this.host.contentView.removeChildView(this.view);
    if (!this.view.webContents.isDestroyed()) this.view.webContents.close();
  }
}
