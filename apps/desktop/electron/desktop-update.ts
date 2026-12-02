import type { AppUpdater } from 'electron-updater';
import type { DesktopUpdate, SyncStatus, Task, UpdateAction } from '@classmemo/shared';

type UpdateEngine = Pick<AppUpdater, 'autoDownload' | 'autoInstallOnAppQuit' | 'allowPrerelease' | 'allowDowngrade' |
  'checkForUpdates' | 'downloadUpdate' | 'quitAndInstall' | 'on'>;

const checkInterval = 6 * 60 * 60_000;

export function restartBlocker(dirty: boolean, busy: boolean, audio: string, tasks: Pick<Task, 'status'>[], sync: SyncStatus['status'], presenting = false) {
  if (presenting) return '学生屏正在展示。请在课堂结束展示后再重启。';
  if (dirty) return '请先保存或放弃当前草稿。';
  if (audio !== 'idle') return '请先结束录音并保存录音内容。';
  if (tasks.some(task => task.status === 'running' || task.status === 'queued')) return '请等待后台任务完成，或先取消任务。';
  if (sync === 'syncing') return '正在同步，请等同步结束后再安装。';
  if (busy) return '正在处理工作台操作，请稍后重试。';
}

function updateFailure(error: unknown, installing: boolean) {
  const message = String(error);
  if (/sha512|checksum|signature|code ?sign|签名|ShipIt/i.test(message)) return '安装包校验或签名验证失败。请重新检查更新，或从正式发布页获取安装包。';
  if (/ENOSPC|space left/i.test(message)) return '磁盘空间不足。请释放空间后重试。';
  return installing ? '安装程序未能完成更新。可以重新检查更新，或从正式发布页下载安装包。'
    : '更新服务未能完成请求。请检查网络后重试，或查看正式发布页。';
}

export class DesktopUpdates {
  private state: DesktopUpdate;
  private lastCheckAt?: number;
  private timer?: ReturnType<typeof setTimeout>;
  private pendingDownload?: { version: string; nativeReady: boolean };

  checkWhenDue() {
    const elapsed = this.lastCheckAt === undefined ? Infinity : Date.now() - this.lastCheckAt;
    if (!this.engine || (elapsed >= 0 && elapsed < checkInterval)) return;
    if (['idle', 'current', 'error', 'unpublished'].includes(this.state.phase) || (this.preview && this.state.phase === 'available')) {
      void this.handle('check');
    }
  }

  startAutomaticChecks() {
    if (!this.engine || this.timer) return;
    const tick = () => {
      this.checkWhenDue();
      const elapsed = Date.now() - (this.lastCheckAt ?? Date.now());
      this.timer = setTimeout(tick, elapsed > 0 && elapsed < checkInterval ? checkInterval - elapsed : checkInterval);
      this.timer.unref();
    };
    this.timer = setTimeout(tick, 30_000);
    this.timer.unref();
  }

  stopAutomaticChecks() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  get installing() { return this.state.phase === 'installing'; }

  constructor(private readonly current: string, private readonly engine: UpdateEngine | undefined,
    private readonly artifactSuffix: string, private readonly prepareInstall: () => Promise<string | undefined>,
    private readonly lockWorkspace: (locked: boolean) => void,
    private readonly notifyVersion?: (version: string) => void, private readonly preview = false,
    private readonly nativeMac?: { on(event: 'update-downloaded', listener: () => void): unknown }) {
    this.state = engine ? { current, phase: 'idle' } :
      { current, phase: 'unsupported', detail: '此版本请从发布页下载更新。' };
    if (!engine) return;
    engine.autoDownload = false;
    engine.autoInstallOnAppQuit = !this.preview;
    engine.allowPrerelease = false;
    engine.allowDowngrade = false;
    engine.on('download-progress', progress => {
      if (this.state.phase === 'downloading' && Number.isFinite(progress.percent)) {
        this.state = { ...this.state, percent: Math.max(0, Math.min(100, Math.round(progress.percent))) };
      }
    });
    // On Mac the download promise ends when the ZIP reaches Squirrel, before native verification finishes.
    if (!this.preview) nativeMac?.on('update-downloaded', () => {
      if (!this.pendingDownload) return;
      this.pendingDownload.nativeReady = true;
      if (this.state.phase === 'verifying') this.markReady(this.pendingDownload.version);
    });
    engine.on('error', error => {
      if (['downloading', 'verifying', 'ready', 'installing'].includes(this.state.phase)) this.fail(error);
    });
  }

  private markReady(version: string) {
    this.pendingDownload = undefined;
    this.state = { current: this.current, phase: 'ready', version };
    this.notifyVersion?.(version);
  }

  private fail(error: unknown) {
    this.pendingDownload = undefined;
    const installing = this.installing;
    const wasPrepared = installing || this.state.phase === 'ready';
    if (installing) this.lockWorkspace(false);
    const code = (error as NodeJS.ErrnoException | null)?.code;
    const missingFeed = this.state.phase === 'checking' &&
      (code === 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' || code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND');
    this.state = missingFeed ? { current: this.current, phase: 'unpublished' } :
      { current: this.current, phase: 'error', detail: updateFailure(error, installing) };
    if (wasPrepared || (this.preview && missingFeed)) this.notifyVersion?.('');
  }

  private async check() {
    const result = await this.engine!.checkForUpdates();
    if (!result) throw Error('更新服务未启用。');
    if (!result.isUpdateAvailable) {
      this.state = { current: this.current, phase: 'current' };
      if (this.preview) this.notifyVersion?.('');
      return;
    }
    const { version, files } = result.updateInfo;
    const archiveType = this.artifactSuffix.slice(this.artifactSuffix.lastIndexOf('.'));
    const candidates = files.filter(file => file.url.endsWith(archiveType));
    if (!candidates.length || candidates.some(file => !file.url.endsWith(this.artifactSuffix) || !file.sha512)) {
      this.state = { current: this.current, phase: 'error', detail: '此版本缺少与本机架构匹配的安装包或校验值。' };
      if (this.preview) this.notifyVersion?.('');
      return;
    }
    this.state = { current: this.current, phase: 'available', version };
    if (this.preview) this.notifyVersion?.(version);
    else await this.handle('download');
  }

  private snapshot(): DesktopUpdate {
    return { ...this.state, preview: this.preview, lastCheckAt: this.lastCheckAt };
  }

  async handle(action: UpdateAction): Promise<DesktopUpdate> {
    if (!['status', 'check', 'download', 'install'].includes(action)) throw Error('更新操作无效。');
    if (action === 'status' || !this.engine || ['checking', 'downloading', 'verifying', 'installing'].includes(this.state.phase)) return this.snapshot();
    if (action === 'check' && this.state.phase !== 'ready') {
      this.lastCheckAt = Date.now();
      this.state = { current: this.current, phase: 'checking' };
      void this.check().catch(error => this.fail(error));
    } else if (action === 'download' && !this.preview && this.state.phase === 'available' && this.state.version) {
      const version = this.state.version;
      const attempt = { version, nativeReady: !this.nativeMac };
      this.pendingDownload = attempt;
      this.state = { current: this.current, phase: 'downloading', version, percent: 0 };
      void this.engine.downloadUpdate().then(() => {
        if (this.pendingDownload !== attempt) return;
        if (attempt.nativeReady) this.markReady(version);
        else this.state = { current: this.current, phase: 'verifying', version };
      }).catch(error => { if (this.pendingDownload === attempt) this.fail(error); });
    } else if (action === 'install' && this.state.phase === 'ready') {
      const preparing: DesktopUpdate = { ...this.state, phase: 'installing', detail: undefined };
      this.state = preparing;
      this.lockWorkspace(true);
      try {
        const blocked = await this.prepareInstall().catch(() => '暂时无法确认录音和后台任务的状态。更新已保留，请稍后再试。');
        if (this.state !== preparing) return this.snapshot();
        if (blocked) {
          this.lockWorkspace(false);
          this.state = { ...this.state, phase: 'ready', detail: blocked };
        } else {
          this.engine.quitAndInstall(false, true);
        }
      } catch (error) {
        if (this.state === preparing) this.fail(error);
      }
    }
    return this.snapshot();
  }
}
