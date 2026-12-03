import { fileIo as fs } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';
import type { NoteMedia } from './Notebook';
import type { SyncSpace } from './SyncSpace';
import { MediaProblem } from './StreamBlob';

interface AttachmentManifest {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  sha256: string;
  createdAt: string;
}

export async function uploadMedia(media: NoteMedia, space: SyncSpace, cacheDir: string): Promise<void> {
  try {
    const stat = await fs.stat(media.path);
    if (stat.size !== media.size || stat.size <= 0 || stat.size > 256 * 1024 * 1024)
      throw new Error('附件大小无效。');
  } catch (_) { throw new MediaProblem('附件原件不可用，请在详情中检查或导出原件。'); }
  await space.putFile('blobs/' + media.sha256 + '.bin', media.path, media.size, media.sha256, cacheDir);
  const manifest: AttachmentManifest = {
    id: media.id, name: media.name, mimeType: media.mime, size: media.size, sha256: media.sha256, createdAt: media.createdAt
  };
  await space.put('attachments/' + media.id + '.json', new util.TextEncoder().encodeInto(JSON.stringify(manifest)));
}
