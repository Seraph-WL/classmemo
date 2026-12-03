import { abilityAccessCtrl, common } from '@kit.AbilityKit';
import { fileIo as fs, fileUri, picker } from '@kit.CoreFileKit';
import { photoAccessHelper } from '@kit.MediaLibraryKit';
import { media } from '@kit.MediaKit';
import { window } from '@kit.ArkUI';
import type { NoteMedia } from '../data/Notebook';
import { importCapturedFile, VoiceCapture } from './CaptureFiles';
import { pendingCaptures } from './PendingCapture';

@Component
export struct NativeCapture {
  onCapture: (media: NoteMedia) => Promise<void> = async () => {};
  @StorageLink('harmonyBackgroundTick') @Watch('finishOnLeave') private backgroundTick: number = 0;
  @State private recording: boolean = false;
  @State private busy: boolean = false;
  @State private seconds: number = 0;
  @State private message: string = '';
  @State private needsPermission: boolean = false;
  @State private retry: boolean = false;
  private pending?: NoteMedia;
  private voice: VoiceCapture = new VoiceCapture();
  private clock: number = -1;
  private visible: boolean = true;

  aboutToAppear(): void { this.visible = true; }
  aboutToDisappear(): void {
    this.visible = false;
    this.finishOnLeave();
  }
  private finishOnLeave(): void { if (this.recording && !this.busy) this.finish(); }
  private context(): common.UIAbilityContext { return this.getUIContext().getHostContext() as common.UIAbilityContext; }
  private async store(item: NoteMedia): Promise<void> {
    this.pending = item;
    this.retry = true;
    try {
      await this.onCapture(item);
    } catch (error) {
      // The page owns a durable retry and export entry once staging succeeds.
      if (pendingCaptures(this.context().filesDir).some((draft) => draft.media.id === item.id)) {
        this.pending = undefined;
        this.retry = false;
      }
      throw error as Error;
    }
    this.pending = undefined;
    this.retry = false;
  }
  private async chooseFile(photo: boolean): Promise<void> {
    if (this.busy || this.recording) return;
    this.busy = true;
    this.message = '';
    try {
      let uris: string[];
      if (photo) {
        const selected = await new photoAccessHelper.PhotoViewPicker().select({
          MIMEType: photoAccessHelper.PhotoViewMIMETypes.IMAGE_TYPE, maxSelectNumber: 1
        });
        uris = selected.photoUris;
      } else {
        uris = await new picker.AudioViewPicker(this.context()).select({ maxSelectNumber: 1 });
      }
      if (uris.length > 0) await this.store(await importCapturedFile(this.context(), uris[0], photo));
    } catch (err) {
      this.message = (err as Error).message || '没能保存附件，请再选一次。';
    }
    finally { this.busy = false; }
  }
  private async start(): Promise<void> {
    if (this.busy || this.recording) return;
    this.busy = true;
    this.message = '';
    try {
      const ctx = this.context();
      const result = await abilityAccessCtrl.createAtManager().requestPermissionsFromUser(ctx, ['ohos.permission.MICROPHONE']);
      this.needsPermission = result.authResults[0] !== 0;
      if (this.needsPermission) { this.message = '录音需要麦克风权限，仍可用文字记下。'; return; }
      if (!this.visible) return;
      await this.voice.start(ctx);
      this.recording = true;
      this.seconds = 0;
      const began = Date.now();
      this.clock = setInterval(() => { this.seconds = Math.floor((Date.now() - began) / 1000); }, 500);
    } catch (err) {
      const error = err as Error;
      console.warn('ClassMemo AVRecorder: ' + error.message);
      this.message = '录音未能开始，请检查麦克风后重试。';
    }
    finally {
      this.busy = false;
      if (!this.visible) this.finishOnLeave();
    }
  }
  private async finish(): Promise<void> {
    if (!this.recording || this.busy) return;
    this.busy = true;
    clearInterval(this.clock);
    this.clock = -1;
    try { await this.store(await this.voice.finish()); }
    catch (err) { this.message = (err as Error).message || '未能保存录音。'; }
    finally { this.recording = false; this.busy = false; }
  }
  private async settings(): Promise<void> {
    try {
      const result = await abilityAccessCtrl.createAtManager().requestPermissionOnSetting(this.context(), ['ohos.permission.MICROPHONE']);
      this.needsPermission = result[0] !== 0;
      if (!this.needsPermission) this.message = '麦克风已允许，可以开始录音。';
    } catch (_) { this.message = '请在系统设置的应用权限中允许 ClassMemo 使用麦克风。'; }
  }
  private async saveAgain(): Promise<void> {
    if (!this.pending || this.busy) return;
    this.busy = true;
    try { await this.store(this.pending); this.message = ''; }
    catch (_) { this.message = '附件仍在本机，可重新保存。'; }
    finally { this.busy = false; }
  }
  build() {
    Column({ space: 8 }) {
      Row({ space: 10 }) {
        Button(this.recording ? '结束并保存  ' + Math.floor(this.seconds / 60) + ':' + (this.seconds % 60).toString().padStart(2, '0') : '录一段')
          .id('capture-voice').layoutWeight(1).height(44).fontSize(15)
          .fontColor(this.recording ? '#FFFFFF' : $r('sys.color.font_primary'))
          .backgroundColor(this.recording ? '#994235' : $r('sys.color.comp_background_tertiary'))
          .enabled(!this.busy && !this.retry).onClick(() => { if (this.recording) this.finish(); else this.start(); })
        Button('选照片').id('capture-photo').layoutWeight(1).height(44).fontSize(15)
          .fontColor($r('sys.color.font_primary')).backgroundColor($r('sys.color.comp_background_tertiary'))
          .enabled(!this.busy && !this.recording && !this.retry).onClick(() => this.chooseFile(true))
      }.width('100%')
      if (!this.recording && !this.retry) {
        Button('导入录音文件', {type: ButtonType.Normal}).id('capture-audio-file').height(40)
          .fontSize(14).fontColor($r('app.color.cm_accent')).backgroundColor(Color.Transparent)
          .enabled(!this.busy).onClick(() => this.chooseFile(false))
      }
      if (this.message) {
        Text(this.message).fontSize(13).fontColor($r('sys.color.font_secondary')).width('100%')
      }
      if (this.needsPermission) {
        Button('打开麦克风权限').onClick(() => this.settings())
      }
      if (this.retry && !this.busy) {
        Button('重新保存附件').onClick(() => this.saveAgain())
      }
    }.width('100%')
  }
}

@Component
export struct NativeAttachment {
  media!: NoteMedia;
  @State private preview: boolean = false;
  @State private zoom: boolean = false;
  @State private topInset: number = 40;
  @State private bottomInset: number = 32;
  @State private leftInset: number = 0;
  @State private rightInset: number = 0;
  @State private playing: boolean = false;
  @State private opening: boolean = false;
  @State private message: string = '';
  private player?: media.AVPlayer;
  private file?: fs.File;
  private generation: number = 0;
  aboutToDisappear(): void { this.stop(); }
  private async stop(): Promise<void> {
    this.generation++;
    const player = this.player;
    const file = this.file;
    this.player = undefined;
    this.file = undefined;
    this.playing = false;
    this.opening = false;
    try { if (player) await player.release(); }
    finally { if (file) await fs.close(file); }
  }
  private async play(): Promise<void> {
    if (this.player || this.opening) { await this.stop(); return; }
    this.message = '';
    this.opening = true;
    const run = ++this.generation;
    try {
      const file = await fs.open(this.media.path, fs.OpenMode.READ_ONLY);
      if (run !== this.generation) { await fs.close(file); return; }
      this.file = file;
      const player = await media.createAVPlayer();
      if (run !== this.generation) { await player.release(); return; }
      this.player = player;
      player.on('error', () => {
        if (run !== this.generation) return;
        this.message = '录音暂时无法播放，可以导出原件。'; this.stop();
      });
      player.on('stateChange', async (state: media.AVPlayerState) => {
        if (run !== this.generation) return;
        try {
          if (state === 'initialized') await player.prepare();
          if (state === 'prepared') await player.play();
          if (state === 'playing') { this.playing = true; this.opening = false; }
          if (state === 'completed') await this.stop();
        } catch (_) { if (run === this.generation) { this.message = '播放中断，可重新播放。'; await this.stop(); } }
      });
      player.fdSrc = { fd: file.fd };
    } catch (_) { if (run === this.generation) { this.message = '没能打开录音。'; await this.stop(); } }
  }
  private async exportOriginal(): Promise<void> {
    try {
      const ctx = this.getUIContext().getHostContext() as common.UIAbilityContext;
      const target = await new picker.DocumentViewPicker(ctx).save({ newFileNames: [this.media.name] });
      if (!target.length) return;
      const output = await fs.open(target[0], fs.OpenMode.WRITE_ONLY | fs.OpenMode.TRUNC);
      try { await fs.copyFile(this.media.path, output.fd); } finally { await fs.close(output); }
      this.message = '已导出原件';
    } catch (_) { this.message = '原件仍在本机，可以重新导出。'; }
  }
  private updatePreviewInsets(): void {
    try {
      const ui = this.getUIContext();
      const context = ui.getHostContext() as common.UIAbilityContext;
      const host = context.windowStage.getMainWindowSync();
      const bars = host.getWindowAvoidArea(window.AvoidAreaType.TYPE_SYSTEM);
      const cutout = host.getWindowAvoidArea(window.AvoidAreaType.TYPE_CUTOUT);
      const gesture = host.getWindowAvoidArea(window.AvoidAreaType.TYPE_NAVIGATION_INDICATOR);
      this.topInset = ui.px2vp(Math.max(bars.topRect.height, cutout.topRect.height));
      this.bottomInset = ui.px2vp(Math.max(bars.bottomRect.height, cutout.bottomRect.height, gesture.bottomRect.height));
      this.leftInset = ui.px2vp(Math.max(bars.leftRect.width, cutout.leftRect.width, gesture.leftRect.width));
      this.rightInset = ui.px2vp(Math.max(bars.rightRect.width, cutout.rightRect.width, gesture.rightRect.width));
    } catch (_) { /* Retain the previous window insets while the host changes. */ }
  }

  @Builder
  private photoDetail() {
    Column() {
      Row({ space: 8 }) {
        Text(this.media.name).fontSize(16).fontColor($r('app.color.cm_ink')).fontWeight(FontWeight.Medium)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis }).layoutWeight(1)
        Button(this.zoom ? '适应屏幕' : '查看细节').id('photo-zoom').fontSize(14).height(44)
          .backgroundColor($r('app.color.cm_soft')).fontColor($r('app.color.cm_accent'))
          .onClick(() => { this.zoom = !this.zoom; })
        Button('关闭').id('photo-close').fontSize(14).height(44)
          .backgroundColor($r('app.color.cm_accent')).fontColor($r('app.color.cm_onaccent'))
          .onClick(() => { this.preview = false; })
      }.padding({ top: this.topInset + 6, left: this.leftInset + 12, right: this.rightInset + 12, bottom: 6 })
        .width('100%').backgroundColor($r('app.color.cm_card'))
      Scroll() {
        Scroll() {
          Image(fileUri.getUriFromPath(this.media.path)).width(this.zoom ? '240%' : '100%')
            .objectFit(ImageFit.Contain).accessibilityText(this.media.name)
        }.scrollable(ScrollDirection.Horizontal).width('100%')
      }.layoutWeight(1).width('100%').margin({ bottom: this.bottomInset })
    }.height('100%').width('100%').backgroundColor($r('app.color.cm_page'))
      .onSizeChange(() => { this.updatePreviewInsets(); })
  }
  build() {
    Column({space:10}) {
      if (this.media.mime.startsWith('image/')) {
        Image(fileUri.getUriFromPath(this.media.path)).width('100%').height(260).objectFit(ImageFit.Contain)
          .accessibilityText('查看原图，' + this.media.name).id('attachment-photo')
          .onClick(() => { this.updatePreviewInsets(); this.zoom = false; this.preview = true; })
          .bindContentCover($$this.preview, this.photoDetail())
      } else {
        Button(this.playing ? '停止播放' : this.opening ? '正在打开录音' : '播放录音')
          .id('attachment-play').onClick(() => this.play())
      }
      Button('导出原件').id('export-original').type(ButtonType.Normal).borderRadius(10)
        .fontColor($r('sys.color.font_primary')).backgroundColor($r('sys.color.comp_background_tertiary'))
        .onClick(() => this.exportOriginal())
      if (this.message) { Text(this.message).fontSize(13).fontColor($r('sys.color.font_secondary')) }
    }.width('100%')
  }
}
