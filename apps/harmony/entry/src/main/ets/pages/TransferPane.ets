import { Notebook, DavSettings } from '../data/Notebook';
import { parseWebDavHandoff } from '../data/WebDavHandoff';

@Component
export struct TransferPane {
  notebook: Notebook | undefined = undefined;
  @Prop pending: number = 0;
  onSent: () => Promise<void> = async () => {};
  onDirty: (dirty: boolean) => void = () => {};
  @State private endpoint: string = '';
  @State private prefix: string = 'classmemo';
  @State private username: string = '';
  @State private password: string = '';
  @State private passphrase: string = '';
  @State private configured: boolean = false;
  @State private editing: boolean = false;
  @State private busy: boolean = true;
  @State private failure: string = '';
  @State private importError: string = '';
  @State private imported: boolean = false;
  @State private result: string = '';
  private saved?: DavSettings;

  aboutToAppear(): void { this.readSettings(); }

  private assign(config: DavSettings): void {
    this.endpoint = config.endpoint;
    this.prefix = config.prefix;
    this.username = config.username;
    this.password = config.password;
    this.passphrase = config.passphrase;
  }

  private checkDirty(): void {
    const saved = this.saved;
    this.onDirty(!!saved && (this.endpoint !== saved.endpoint || this.prefix !== saved.prefix ||
      this.username !== saved.username || this.password !== saved.password || this.passphrase !== saved.passphrase));
  }

  private importConnection(text: string): boolean {
    if (this.configured) return false;
    try {
      const connection = parseWebDavHandoff(text);
      if (!connection) return false;
      this.endpoint = connection.endpoint;
      this.prefix = connection.prefix;
      this.username = ''; this.password = ''; this.passphrase = '';
      this.importError = ''; this.imported = true; this.failure = '';
      this.checkDirty();
    } catch (e) {
      this.imported = false;
      this.importError = (e as Error).message;
    }
    return true;
  }

  private async readSettings(): Promise<void> {
    if (!this.notebook) return;
    this.busy = true;
    this.failure = '';
    try {
      const config = await this.notebook.settings();
      this.saved = config;
      this.assign(config);
      this.configured = !!config.endpoint;
      this.editing = !this.configured;
    } catch (e) {
      this.failure = '读取连接设置失败，请重试。';
    } finally { this.busy = false; }
  }

  private async saveSettings(): Promise<void> {
    if (!this.notebook || this.busy || this.importError) return;
    this.busy = true;
    this.failure = '';
    this.result = '';
    try {
      const config: DavSettings = {
        endpoint: this.endpoint.trim(), prefix: this.prefix.trim(), username: this.username.trim(),
        password: this.password, passphrase: this.passphrase
      };
      await this.notebook.configure(config);
      this.saved = config;
      this.assign(config);
      this.configured = true;
      this.imported = false;
      this.editing = false;
      this.onDirty(false);
      this.result = '连接设置已保存。';
      await this.onSent();
    } catch (e) {
      this.failure = (e as Error).message || '未能保存连接设置。';
    } finally { this.busy = false; }
  }

  private async send(): Promise<void> {
    if (!this.notebook || this.busy) return;
    this.busy = true;
    this.failure = '';
    this.result = '';
    try {
      const sent = await this.notebook.send();
      this.result = sent ? '已发送 ' + sent + ' 条。电脑同步后即可查看。' : '本机记录已发到同步空间。';
    } catch (e) {
      this.failure = (e as Error).message || '发送失败，手机里的记录已保留。';
    } finally {
      try { await this.onSent(); } finally { this.busy = false; }
    }
  }

  @Builder
  private field(id: string, label: string, hint: string, read: () => string, secret: boolean, apply: (text: string) => void) {
    Column({ space: 6 }) {
      Text(label).fontSize(14).fontWeight(FontWeight.Medium).fontColor($r('app.color.cm_text'))
      TextInput({ text: read(), placeholder: hint })
        .type(secret ? InputType.Password : InputType.Normal)
        .fontSize(16).fontColor($r('app.color.cm_ink')).placeholderColor($r('app.color.cm_muted'))
        .backgroundColor($r('app.color.cm_page')).borderRadius(9).height(46)
        .onPaste((text: string, event: PasteEvent) => {
          if (id === 'dav-endpoint' && this.importConnection(text)) event.preventDefault?.();
        })
        .id(id).accessibilityText(label).enabled(!this.busy).onChange((text: string) => { apply(text); this.checkDirty(); })
    }.width('100%').alignItems(HorizontalAlign.Start)
  }

  build() {
    Column({ space: 14 }) {
      if (this.editing) {
        Column({ space: 15 }) {
          Text('连接电脑的同步空间').fontSize(20).fontColor($r('app.color.cm_ink')).fontWeight(FontWeight.Bold)
          Text(this.configured ? '请填写与电脑相同的同步空间信息。' : '可在地址框粘贴电脑同步设置里复制的连接信息，也可手动填写。')
            .fontSize(14).lineHeight(21).fontColor($r('app.color.cm_muted'))
          this.field('dav-endpoint', 'WebDAV 地址', 'https://…', () => this.endpoint, false, (v: string) => {
            if (v !== this.endpoint && !this.importConnection(v)) {
              this.endpoint = v; this.imported = false; this.importError = '';
            }
          })
          if (this.importError) {
            Text(this.importError).fontSize(14).lineHeight(21).fontColor($r('app.color.cm_error'))
          }
          this.field('dav-prefix', '同步目录', '留空使用远端地址的根目录', () => this.prefix, false, (v: string) => { this.prefix = v; })
          if (this.imported) {
            Text('已填入地址和目录。请核对后按需填写账号、密码和同步加密口令，再点「保存连接设置」。')
              .fontSize(14).lineHeight(21).fontColor($r('app.color.cm_accent'))
          }
          this.field('dav-username', 'WebDAV 用户名', '如服务商要求', () => this.username, false, (v: string) => { this.username = v; })
          this.field('dav-password', 'WebDAV 密码', '如服务商要求', () => this.password, true, (v: string) => { this.password = v; })
          this.field('dav-passphrase', '同步加密口令', '电脑端已启用加密时填写', () => this.passphrase, true, (v: string) => { this.passphrase = v; })
          Button(this.busy ? '正在保存…' : '保存连接设置').id('dav-save')
            .width('100%').height(46).borderRadius(10).fontSize(16)
            .fontColor($r('app.color.cm_onaccent')).backgroundColor($r('app.color.cm_accent'))
            .enabled(!this.busy && !this.importError && !!this.endpoint.trim())
            .onClick(() => { this.saveSettings(); })
          if (this.configured) {
            Button('取消', { type: ButtonType.Normal }).width('100%').height(44)
              .fontColor($r('app.color.cm_accent')).backgroundColor(Color.Transparent)
              .enabled(!this.busy).onClick(() => {
                if (this.saved) this.assign(this.saved);
                this.failure = ''; this.editing = false; this.onDirty(false);
              })
          }
        }.alignItems(HorizontalAlign.Start).width('100%').padding(18).backgroundColor($r('app.color.cm_card')).borderRadius(16)
      } else if (this.configured) {
        Column({ space: 12 }) {
          SymbolGlyph($r('sys.symbol.arrow_2_circlepath')).fontSize(24).fontColor([$r('app.color.cm_accent')])
          Text(this.pending ? this.pending + ' 条记录待发送' : '没有待发送的记录')
            .fontSize(20).fontWeight(FontWeight.Bold).fontColor($r('app.color.cm_ink'))
          Text('手机发送到同步空间后，在电脑端同步即可查看。')
            .fontSize(14).lineHeight(21).fontColor($r('app.color.cm_muted'))
          Button(this.busy ? '正在发送…' : '发送到同步空间').id('dav-send')
            .width('100%').height(46).borderRadius(10).fontColor($r('app.color.cm_onaccent'))
            .backgroundColor($r('app.color.cm_accent')).enabled(!this.busy && this.pending > 0)
            .onClick(() => { this.send(); })
        }.width('100%').padding(18).alignItems(HorizontalAlign.Start).backgroundColor($r('app.color.cm_card')).borderRadius(16)
        Button('编辑连接设置', { type: ButtonType.Normal }).width('100%').height(48).borderRadius(10)
          .backgroundColor($r('app.color.cm_card')).fontColor($r('app.color.cm_accent'))
          .enabled(!this.busy).onClick(() => { this.editing = true; this.failure = ''; this.result = ''; })
      } else if (this.busy) {
        LoadingProgress().width(32).height(32).color($r('app.color.cm_accent'))
      }
      if (this.result) {
        Text(this.result).fontSize(14).fontColor($r('app.color.cm_accent'))
      }
      if (this.failure) {
        Text(this.failure).fontSize(14).lineHeight(21).fontColor($r('app.color.cm_error'))
        if (!this.editing && !this.configured) {
          Button('重试').enabled(!this.busy).onClick(() => { this.readSettings(); })
        }
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
}
