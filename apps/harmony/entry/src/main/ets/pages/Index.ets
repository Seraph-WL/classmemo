import { common } from '@kit.AbilityKit';
import { Notebook, Note, NoteMedia } from '../data/Notebook';
import { NativeCapture, NativeAttachment } from '../capture/NativeCapture';
import { CaptureDraft, stageCapture, commitCapture, pendingCaptures } from '../capture/PendingCapture';
import { TransferPane } from './TransferPane';

function dayLabel(date: Date, year: boolean = false): string {
  return (year ? date.getFullYear() + '年' : '') + (date.getMonth() + 1) + '月' + date.getDate() + '日';
}

function noteTitle(n: Note): string {
  return n.text || n.media?.name || '课堂记录';
}

function stamp(time: string): string {
  const d = new Date(time);
  if (Number.isNaN(d.getTime())) return '';
  return dayLabel(d, d.getFullYear() !== new Date().getFullYear()) + ' ' +
    d.getHours().toString().padStart(2, '0') + ':' + d.getMinutes().toString().padStart(2, '0');
}

@Entry
@Component
struct Index {
  @StorageLink('sharedMediaRevision') @Watch('onSharedMedia') private sharedMediaRevision: number = 0;
  @State private tab: number = 0;
  @State private loading: boolean = true;
  @State private saving: boolean = false;
  @State private loadError: string = '';
  @State private error: string = '';
  @State private draft: string = '';
  @State private draftStored: boolean = false;
  @State private notes: Note[] = [];
  @State private search: string = '';
  @State private visibleCount: number = 30;
  @State private selectedId: string = '';
  @State private editText: string = '';
  private settingsDirty: boolean = false;
  private notebook?: Notebook;
  @State private uncommitted: CaptureDraft[] = [];
  private selected?: Note;
  private writes: Promise<void> = Promise.resolve();
  private scroller: Scroller = new Scroller();
  private quickNoteController: TextAreaController = new TextAreaController();

  aboutToAppear(): void { this.open(); }

  private onSharedMedia(): void {
    if (this.notebook && !this.loading) {
      this.refreshAfterSave().then(() => { this.toast(AppStorage.get<string>('sharedMediaNotice') || '已收下分享的照片'); });
    }
  }

  private async open(): Promise<void> {
    this.loading = true; this.loadError = '';
    try {
      const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
      this.notebook = await Notebook.open(context);
      await this.recoverCaptures();
      this.draft = await this.notebook.draft();
      this.draftStored = !!this.draft;
      await this.refresh();
    } catch (_) { this.loadError = '未能打开本机记录，请重试。'; }
    finally { this.loading = false; }
  }

  private async refresh(): Promise<void> {
    if (this.notebook) this.notes = await this.notebook.list();
  }

  private async refreshAfterSave(): Promise<void> {
    try { await this.refresh(); } catch (_) { this.loadError = '记录已保存，重新载入后可查看。'; }
  }

  private changeDraft(value: string): void {
    this.draft = value; this.draftStored = false; this.error = '';
    this.writes = this.writes.then(async () => {
      if (!this.notebook || this.draft !== value) return;
      try {
        await this.notebook.setDraft(value);
        if (this.draft === value) this.draftStored = !!value;
      } catch (_) {
        if (this.draft === value) this.error = '草稿尚未保存，可点「记下」重试。';
      }
    });
  }

  private toast(message: string): void {
    try { this.getUIContext().getPromptAction().showToast({ message: message }); } catch (_) { /* The window may already be in the background. */ }
  }

  private filesDir(): string {
    return (this.getUIContext().getHostContext() as common.UIAbilityContext).filesDir;
  }

  private async recoverCaptures(): Promise<void> {
    const book = this.notebook;
    if (!book) return;
    const dir = this.filesDir();
    const drafts = pendingCaptures(dir);
    for (const capture of drafts) {
      try { await commitCapture(dir, book, capture); }
      catch (_) { /* Leave this capture available for retry or export. */ }
    }
    this.uncommitted = pendingCaptures(dir);
  }

  private async retryCaptured(): Promise<void> {
    if (this.saving) return;
    this.saving = true;
    try {
      await this.writes;
      await this.recoverCaptures();
      if (this.notebook) {
        const stored = await this.notebook.draft();
        this.draft = stored; this.draftStored = !!stored;
      }
      await this.refreshAfterSave();
    } finally { this.saving = false; }
  }

  private async commit(media?: NoteMedia): Promise<void> {
    const original = this.draft;
    const capture = media ? stageCapture(this.filesDir(), media, original) : undefined;
    if (!this.notebook || (!original.trim() && !capture) || this.saving) {
      if (capture) { this.uncommitted = pendingCaptures(this.filesDir()); throw new Error('附件已暂存，请稍后重试。'); }
      return;
    }
    this.saving = true; this.error = '';
    try {
      await this.writes;
      if (capture) {
        await commitCapture(this.filesDir(), this.notebook, capture);
        this.uncommitted = pendingCaptures(this.filesDir());
      } else {
        await this.notebook.save(original);
      }
      if (this.draft === (capture ? capture.text : original)) { this.draft = ''; this.draftStored = false; }
      this.quickNoteController.stopEditing();
      await this.refreshAfterSave();
      this.toast('已保存到本机课堂记录');
    } catch (_) {
      this.error = capture ? '附件已暂存，稍后可以重新保存。' : '未能保存到本机，请重试。';
      if (capture) { this.uncommitted = pendingCaptures(this.filesDir()); throw new Error(this.error); }
    } finally { this.saving = false; }
  }

  private show(note: Note): void {
    this.selected = note; this.editText = note.text; this.selectedId = note.id; this.error = '';
    this.scroller.scrollTo({ xOffset: 0, yOffset: 0 });
  }

  private closeEditor(): void {
    if (this.saving) return;
    if (this.editText === this.selected?.text) { this.selectedId = ''; this.error = ''; return; }
    this.getUIContext().showAlertDialog({
      title: '放弃这次修改？', message: '上次保存的记录会保留。',
      primaryButton: { value: '继续编辑', action: () => {} },
      secondaryButton: { value: '放弃修改', action: () => { this.selectedId = ''; this.error = ''; } }
    });
  }

  onBackPress(): boolean {
    if (this.selectedId) { this.closeEditor(); return true; }
    if (this.tab !== 0) { this.go(0); return true; }
    return false;
  }

  private async saveEdit(): Promise<void> {
    if (!this.notebook || !this.selectedId || (!this.editText.trim() && !this.selected?.media) || this.saving) return;
    this.saving = true; this.error = '';
    try {
      this.selected = await this.notebook.save(this.editText.trim(), this.selectedId);
      await this.refreshAfterSave();
      this.selectedId = '';
      this.toast('修改已保存到本机');
    } catch (_) { this.error = '未能保存修改，请重试。'; }
    finally { this.saving = false; }
  }

  private go(target: number): void {
    if (target === this.tab) return;
    if (this.tab === 2 && this.settingsDirty) {
      this.getUIContext().showAlertDialog({
        title: '放弃未保存的连接设置？', message: '上次保存的配置会保留。',
        primaryButton: { value: '继续编辑', action: () => {} },
        secondaryButton: { value: '放弃修改', action: () => { this.settingsDirty = false; this.go(target); } }
      });
      return;
    }
    this.tab = target; this.error = '';
    this.scroller.scrollTo({ xOffset: 0, yOffset: 0 });
  }

  private filtered(): Note[] {
    const q = this.search.trim().toLowerCase();
    return q ? this.notes.filter((n: Note) => noteTitle(n).toLowerCase().includes(q) || (!!n.media && n.media.name.toLowerCase().includes(q))) : this.notes;
  }

  @Builder
  private row(note: Note) {
    Row({ space: 12 }) {
      SymbolGlyph(note.media ? (note.media.mime.startsWith('image/') ? $r('sys.symbol.picture') : $r('sys.symbol.mic')) :
        $r('sys.symbol.doc_text')).fontSize(20).fontColor([$r('app.color.cm_accent')])
        .width(40).height(40).backgroundColor($r('app.color.cm_soft')).borderRadius(11)
      Column({ space: 5 }) {
        Text(noteTitle(note)).fontSize(16).lineHeight(22).fontColor($r('app.color.cm_ink'))
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
        Text(stamp(note.updatedAt) + (note.pending ? ' · 待发送' : ' · 已发送'))
          .fontSize(12).fontColor($r('app.color.cm_muted'))
      }.layoutWeight(1).alignItems(HorizontalAlign.Start)
      SymbolGlyph($r('sys.symbol.chevron_right')).fontSize(14).fontColor([$r('app.color.cm_muted')])
    }.width('100%').padding({ left: 14, right: 14, top: 14, bottom: 14 })
      .backgroundColor($r('app.color.cm_card')).borderRadius(12)
      .id('record-' + note.id).accessibilityGroup(true).accessibilityText(noteTitle(note) + '，' + stamp(note.updatedAt)).onClick(() => { this.show(note); })
  }

  @Builder
  private composer() {
    Column({ space: 12 }) {
      Row({ space: 8 }) {
        SymbolGlyph($r('sys.symbol.square_and_pencil')).fontSize(20).fontColor([$r('app.color.cm_panel_muted')])
        Text('随手记').fontSize(20).fontColor($r('app.color.cm_panel_text')).fontWeight(FontWeight.Bold)
      }
      TextArea({ text: this.draft, placeholder: '记下刚才发生的事…', controller: this.quickNoteController })
        .height(98).borderRadius(8).padding(12).fontSize(17)
        .fontColor($r('app.color.cm_pen')).placeholderColor($r('app.color.cm_hint')).backgroundColor($r('app.color.cm_paper'))
        .id('quick-note-text').accessibilityText('随手记正文').enabled(!this.saving).onChange((v: string) => { this.changeDraft(v); })
      Row({ space: 8 }) {
        Text(this.draft ? (this.draftStored ? '草稿已存本机' : '正在保存草稿…') : '').fontSize(13)
          .fontColor($r('app.color.cm_panel_muted')).layoutWeight(1)
        Button(this.saving ? '保存中…' : '记下').id('quick-note-save').fontSize(16).fontWeight(FontWeight.Medium).height(44)
          .padding({ left: 23, right: 23 }).borderRadius(9)
          .backgroundColor($r('app.color.cm_amber')).fontColor('#263B34')
          .enabled(!!this.draft.trim() && !this.saving).onClick(() => { this.commit(); })
      }.width('100%')
    }.width('100%').alignItems(HorizontalAlign.Start).padding(16)
      .backgroundColor($r('app.color.cm_panel')).borderRadius(17)
    if (this.error) { this.errorText() }
    if (this.uncommitted.length) {
      Column({space: 8}) {
        Text('待恢复附件').fontSize(16).fontWeight(FontWeight.Medium)
        ForEach(this.uncommitted, (item: CaptureDraft) => {
          Column() {
            Text(item.media.name)
            if (item.text) { Text(item.text).fontSize(14) }
            NativeAttachment({ media: item.media })
          }
        }, (item: CaptureDraft) => item.media.id)
        Button('重新保存到记录').enabled(!this.saving).onClick(() => { this.retryCaptured(); })
      }.width('100%').alignItems(HorizontalAlign.Start)
    }
    NativeCapture({ onCapture: (media: NoteMedia): Promise<void> => this.commit(media) })
  }

  @Builder
  private errorText() {
    Text(this.error).fontSize(14).fontColor($r('app.color.cm_error')).width('100%')
  }

  @Builder
  private home() {
    this.composer()
    Row() {
      Text('最近记录').fontWeight(FontWeight.Bold).fontSize(19).fontColor($r('app.color.cm_ink')).layoutWeight(1)
      if (this.notes.length) {
        Button('全部记录', { type: ButtonType.Normal }).fontSize(14).height(44)
          .fontColor($r('app.color.cm_accent')).backgroundColor(Color.Transparent).onClick(() => { this.go(1); })
      }
    }.width('100%')
    if (!this.notes.length) {
      Text('记下的文字、照片和录音会出现在这里。').width('100%').fontSize(14).lineHeight(21).fontColor($r('app.color.cm_muted'))
    } else {
      ForEach(this.notes.slice(0, 3), (n: Note) => { this.row(n) }, (n: Note) => n.id + n.updatedAt + n.pending)
    }
  }

  @Builder
  private records() {
    Search({ value: this.search, placeholder: '搜索记录内容' }).id('record-search').fontColor($r('app.color.cm_ink'))
      .backgroundColor($r('app.color.cm_card')).height(48).borderRadius(12)
      .onChange((s: string) => { this.search = s; this.visibleCount = 30; })
    if (!this.filtered().length) {
      Column({ space: 10 }) {
        SymbolGlyph($r('sys.symbol.doc_text_badge_magnifyingglass')).fontSize(30).fontColor([$r('app.color.cm_accent')])
        Text(this.search.trim() ? '没找到相关记录' : '还没有课堂记录').fontSize(18).fontWeight(FontWeight.Medium).fontColor($r('app.color.cm_ink'))
        Button(this.search.trim() ? '清除搜索' : '写一条随手记').height(44).fontSize(15)
          .backgroundColor($r('app.color.cm_soft')).fontColor($r('app.color.cm_accent'))
          .onClick(() => { if (this.search.trim()) this.search = ''; else this.go(0); })
      }.width('100%').padding(24).backgroundColor($r('app.color.cm_card')).borderRadius(16)
    } else {
      ForEach(this.filtered().slice(0, this.visibleCount), (n: Note) => { this.row(n) }, (n: Note) => n.id + n.updatedAt + n.pending)
      if (this.filtered().length > this.visibleCount) {
        Button('查看更多记录').height(44).width('100%').fontColor($r('app.color.cm_accent'))
          .backgroundColor($r('app.color.cm_card')).onClick(() => { this.visibleCount += 30; })
      }
    }
  }

  @Builder
  private editor() {
    Row() {
      Button('返回', { type: ButtonType.Normal }).height(44).fontSize(16).fontColor($r('app.color.cm_accent'))
        .backgroundColor(Color.Transparent).enabled(!this.saving).onClick(() => { this.closeEditor(); })
      Blank()
      Button(this.saving ? '保存中…' : '保存修改').id('observation-save').height(44).fontSize(15).fontColor($r('app.color.cm_onaccent'))
        .backgroundColor($r('app.color.cm_accent')).borderRadius(9)
        .enabled(!this.saving && (!!this.editText.trim() || !!this.selected?.media) && this.editText.trim() !== this.selected?.text)
        .onClick(() => { this.saveEdit(); })
    }.width('100%')
    Text('课堂记录').width('100%').fontSize(26).fontColor($r('app.color.cm_ink')).fontWeight(FontWeight.Bold)
    if (this.selected) {
      Text(stamp(this.selected.updatedAt)).width('100%').fontSize(14).fontColor($r('app.color.cm_muted'))
      TextArea({ text: this.editText, placeholder: this.selected.media ? '可以给这份资料补充一句说明' : '记录内容' }).height(185).padding(14).borderRadius(14)
        .fontSize(17).fontColor($r('app.color.cm_ink')).backgroundColor($r('app.color.cm_card'))
        .id('observation-body').accessibilityText('记录内容').enabled(!this.saving).onChange((v: string) => { this.editText = v; })
      if (this.selected.media) { NativeAttachment({ media: this.selected.media }) }
    }
    if (this.error) { this.errorText() }
  }

  @Builder
  private navItem(target: number, title: string, icon: Resource) {
    Column({ space: 4 }) {
      SymbolGlyph(icon).fontSize(22).fontColor([this.tab === target ? $r('app.color.cm_accent') : $r('app.color.cm_muted')])
      Text(title).fontSize(12).fontWeight(this.tab === target ? FontWeight.Bold : FontWeight.Regular)
        .fontColor(this.tab === target ? $r('app.color.cm_accent') : $r('app.color.cm_muted'))
    }.id('nav-' + target).height(58).layoutWeight(1).justifyContent(FlexAlign.Center)
      .accessibilityGroup(true).accessibilityText(title).onClick(() => { this.go(target); })
  }

  build() {
    Column() {
      Scroll(this.scroller) {
        Column({ space: 14 }) {
          if (this.selectedId) {
            this.editor()
          } else {
            Row({ space: 12 }) {
              Text(this.tab === 0 ? '今日工作台' : this.tab === 1 ? '课堂记录' : '电脑互通')
                .fontSize(28).fontWeight(FontWeight.Bold).fontColor($r('app.color.cm_ink')).layoutWeight(1)
              if (this.tab === 0) {
                Text(dayLabel(new Date())).fontSize(14).fontColor($r('app.color.cm_muted'))
              }
            }.width('100%')
            if (this.loading) {
              LoadingProgress().width(32).height(32).color($r('app.color.cm_accent'))
            } else if (this.loadError) {
              Text(this.loadError).fontSize(15).fontColor($r('app.color.cm_error'))
              Button('重新载入').onClick(() => { this.open(); })
            } else if (this.tab === 0) {
              this.home()
            } else if (this.tab === 1) {
              this.records()
            } else {
              TransferPane({ notebook: this.notebook, pending: this.notes.filter((n: Note) => n.pending).length,
                onDirty: (dirty: boolean) => { this.settingsDirty = dirty; }, onSent: (): Promise<void> => this.refresh() })
            }
          }
        }.padding({ left: 18, right: 18, top: 18, bottom: 26 }).width('100%').constraintSize({ maxWidth: 680 })
          .alignItems(HorizontalAlign.Start)
      }.width('100%').layoutWeight(1).align(Alignment.Top).scrollBar(BarState.Auto)
      if (!this.selectedId) {
        Row() {
          this.navItem(0, '今日', $r('sys.symbol.house'))
          this.navItem(1, '记录', $r('sys.symbol.book_pages'))
          this.navItem(2, '电脑互通', $r('sys.symbol.arrow_2_circlepath'))
        }.width('100%').backgroundColor($r('app.color.cm_card'))
      }
    }.width('100%').height('100%').backgroundColor($r('app.color.cm_page'))
  }
}
