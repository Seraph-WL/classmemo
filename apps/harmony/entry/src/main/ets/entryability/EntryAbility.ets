import { UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { acceptSharedMedia } from '../capture/SharedMedia';

export default class EntryAbility extends UIAbility {
  onCreate(want: Want): void {
    acceptSharedMedia(this.context, want);
  }

  onNewWant(want: Want): void {
    acceptSharedMedia(this.context, want);
  }

  onBackground(): void {
    AppStorage.setOrCreate('harmonyBackgroundTick', (AppStorage.get<number>('harmonyBackgroundTick') ?? 0) + 1);
  }

  onWindowStageCreate(windowStage: window.WindowStage): void {
    windowStage.loadContent('pages/Index');
  }
}
