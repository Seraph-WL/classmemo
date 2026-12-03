import { common, Want } from '@kit.AbilityKit';
import { systemShare } from '@kit.ShareKit';
import { Notebook } from '../data/Notebook';
import { importPhoto } from './CaptureFiles';

export async function acceptSharedMedia(context: common.UIAbilityContext, want: Want): Promise<void> {
  if (want.action !== 'ohos.want.action.sendData') return;
  let received = 0;
  let failed = 0;
  try {
    const data = await systemShare.getSharedData(want);
    const book = await Notebook.open(context);
    for (const record of data.getRecords()) {
      try {
        const uri = record.uri || '';
        const authority = /^file:\/\/([^/]+)\//.exec(uri);
        if (authority === null || authority[1] === context.abilityInfo.bundleName) {
          throw new Error('图片地址无效。');
        }
        const photo = await importPhoto(context, uri);
        await book.receive(photo, 'gallery-' + photo.sha256);
        received++;
      } catch { failed++; }
    }
  } catch { failed++; }
  if (received || failed) {
    AppStorage.setOrCreate('sharedMediaNotice', failed > 0 ? '已收下 ' + received + ' 张，另有图片未能读取，可从相册重选。' : '照片已收下');
    AppStorage.setOrCreate('sharedMediaRevision', (AppStorage.get<number>('sharedMediaRevision') || 0) + 1);
  }
}
