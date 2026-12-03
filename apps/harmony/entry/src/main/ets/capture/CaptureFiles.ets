import { fileIo as fs, hash, fileUri } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';
import { media } from '@kit.MediaKit';
import { common } from '@kit.AbilityKit';
import type { NoteMedia } from '../data/Notebook';

export async function newCapturePath(ctx: common.UIAbilityContext): Promise<string> {
  const directory = ctx.filesDir + '/captures';
  try { await fs.mkdir(directory, true); } catch (error) {
    if (!(await fs.stat(directory)).isDirectory()) throw error as Error;
  }
  return directory + '/' + util.generateRandomUUID() + '.part';
}

function imageType(header: Uint8Array): string {
  if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return 'image/jpeg';
  if (header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47) return 'image/png';
  let chars = '';
  for (let i = 0; i < header.length; i++) chars += String.fromCharCode(header[i]);
  if (chars.startsWith('GIF87a') || chars.startsWith('GIF89a')) return 'image/gif';
  if (chars.startsWith('RIFF') && chars.substring(8,12) === 'WEBP') return 'image/webp';
  if (chars.startsWith('BM')) return 'image/bmp';
  if (chars.substring(4,8) === 'ftyp') {
    if (['avif','avis'].includes(chars.substring(8,12))) return 'image/avif';
    if (['heic','heix','hevc','hevx','mif1','msf1'].includes(chars.substring(8,12))) return 'image/heif';
  }
  throw new Error('暂时无法读取这种图片，可选择 JPG、PNG 或 HEIF 原图。');
}

function audioType(header: Uint8Array): string {
  let chars = '';
  for (let i = 0; i < header.length; i++) chars += String.fromCharCode(header[i]);
  if (chars.startsWith('RIFF') && chars.substring(8,12) === 'WAVE') return 'audio/wav';
  if (chars.startsWith('OggS')) return 'audio/ogg';
  if (chars.startsWith('fLaC')) return 'audio/flac';
  if (chars.startsWith('#!AMR')) return 'audio/amr';
  if (chars.substring(4,8) === 'ftyp') return 'audio/mp4';
  if (header[0] === 0xff && (header[1] & 0xf6) === 0xf0) return 'audio/aac';
  if (chars.startsWith('ID3') || (header[0] === 0xff && (header[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  throw new Error('无法识别该录音，可导入 M4A、MP3 或 WAV 文件。');
}

export async function retainCapture(path: string, name: string, mime: string): Promise<NoteMedia> {
  const size = (await fs.stat(path)).size;
  if (size <= 0 || size > 256 * 1024 * 1024) throw new Error('请选择非空且不超过 256 MiB 的附件。');
  const digest = (await hash.hash(path, 'sha256')).toLowerCase();
  const dest = path.slice(0, path.lastIndexOf('/') + 1) + digest;
  await fs.rename(path, dest);
  return { id: util.generateRandomUUID(), path: dest, name: name, mime: mime, size: size,
    sha256: digest, createdAt: new Date().toISOString() };
}

export async function importPhoto(ctx: common.UIAbilityContext, uri: string): Promise<NoteMedia> {
  return importCapturedFile(ctx, uri, true);
}

export async function importCapturedFile(ctx: common.UIAbilityContext, uri: string, photo: boolean): Promise<NoteMedia> {
  if (!uri.startsWith('file://')) throw new Error('系统尚未授予读取这个文件的权限。');
  const path = await newCapturePath(ctx);
  const file = await fs.open(uri, fs.OpenMode.READ_ONLY);
  try {
    const size = (await fs.stat(file.fd)).size;
    if (size <= 0 || size > 256 * 1024 * 1024) throw new Error('请选择非空且不超过 256 MiB 的文件。');
    const bytes = new ArrayBuffer(24);
    await fs.read(file.fd, bytes);
    const mime = photo ? imageType(new Uint8Array(bytes)) : audioType(new Uint8Array(bytes));
    // copyFile receives a fresh descriptor so header inspection never moves the start of the copy.
    const source = await fs.open(uri, fs.OpenMode.READ_ONLY);
    try {
      const dest = await fs.open(path, fs.OpenMode.WRITE_ONLY | fs.OpenMode.CREATE);
      try { await fs.copyFile(source.fd, dest.fd); } finally { await fs.close(dest); }
    } finally { await fs.close(source); }
    const suppliedName = new fileUri.FileUri(uri).name;
    const suffix = mime === 'image/jpeg' ? 'jpg' : mime === 'audio/mp4' ? 'm4a' : mime === 'audio/mpeg' ? 'mp3' : mime.substring(6);
    const name = suppliedName.includes('.') ? suppliedName : (photo ? '课堂照片.' : '课堂录音.') + suffix;
    return await retainCapture(path, name, mime);
  } finally {
    await fs.close(file);
    try { await fs.unlink(path); } catch { /* Already committed or never created. */ }
  }
}

export class VoiceCapture {
  private recorder?: media.AVRecorder;
  private file?: fs.File;
  private path: string = '';
  async start(ctx: common.UIAbilityContext): Promise<void> {
    this.path = await newCapturePath(ctx);
    try {
      this.file = await fs.open(this.path, fs.OpenMode.WRITE_ONLY | fs.OpenMode.CREATE | fs.OpenMode.TRUNC);
      this.recorder = await media.createAVRecorder();
      await this.recorder.prepare({
        audioSourceType: media.AudioSourceType.AUDIO_SOURCE_TYPE_MIC,
        profile: { audioBitrate: 64000, audioChannels: 1, audioCodec: media.CodecMimeType.AUDIO_AAC,
          audioSampleRate: 48000, fileFormat: media.ContainerFormatType.CFT_MPEG_4A },
        url: 'fd://' + this.file.fd
      });
      await this.recorder.start();
    } catch (err) {
      await this.release();
      try { await fs.unlink(this.path); } catch { /* No recording file was created. */ }
      throw err as Error;
    }
  }
  private async release(): Promise<void> {
    const recorder = this.recorder;
    const file = this.file;
    this.recorder = undefined;
    this.file = undefined;
    try {
      if (recorder) await recorder.release();
    } finally { if (file) await fs.close(file); }
  }
  async finish(): Promise<NoteMedia> {
    if (!this.recorder) throw new Error('还没有开始录音。');
    try { await this.recorder.stop(); } finally { await this.release(); }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    return retainCapture(this.path, '课堂录音-' + stamp + '.m4a', 'audio/mp4');
  }
}
