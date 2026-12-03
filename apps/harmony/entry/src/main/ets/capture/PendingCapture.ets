import { fileIo as fs } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';
import type { NoteMedia, Notebook } from '../data/Notebook';

// A recorder has no external source to reselect. Journal the immutable media
// reference and its accompanying draft independently of the SQLite transaction.
export interface CaptureDraft { media: NoteMedia; text: string; }
export function stageCapture(filesDir: string, media: NoteMedia, text: string): CaptureDraft {
  const dir = filesDir + '/pending-captures';
  if (!fs.accessSync(dir)) fs.mkdirSync(dir, true);
  const path = dir + '/' + media.id + '.json';
  if (fs.accessSync(path)) return JSON.parse(fs.readTextSync(path)) as CaptureDraft;
  const draft: CaptureDraft = {media: media, text: text};
  const temp = path + '.part';
  const bytes = new util.TextEncoder().encodeInto(JSON.stringify(draft));
  const file = fs.openSync(temp, fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.TRUNC);
  try {
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.writeSync(file.fd, bytes.slice(offset).buffer as ArrayBuffer);
      if (count <= 0) throw new Error('暂存附件失败，请检查手机可用空间。');
      offset += count;
    }
    fs.fsyncSync(file.fd);
  } finally { fs.closeSync(file); }
  fs.renameSync(temp, path);
  return draft;
}

export async function commitCapture(filesDir: string, book: Notebook, draft: CaptureDraft): Promise<void> {
  await book.acceptCapture(draft.media, draft.text);
  // If the process dies before unlink, acceptCapture's durable receipt prevents duplication.
  const path = filesDir + '/pending-captures/' + draft.media.id + '.json';
  if (fs.accessSync(path)) fs.unlinkSync(path);
}

export function pendingCaptures(filesDir: string): CaptureDraft[] {
  const dir = filesDir + '/pending-captures';
  if (!fs.accessSync(dir)) return [];
  const drafts: CaptureDraft[] = [];
  for (const file of fs.listFileSync(dir)) {
    if (file.endsWith('.json')) drafts.push(JSON.parse(fs.readTextSync(dir + '/' + file)) as CaptureDraft);
  }
  return drafts;
}
