import type { STTInitializeOptions, SttEngine } from 'react-native-sherpa-onnx/stt';
import type { TTSInitializeOptions, TtsEngine } from 'react-native-sherpa-onnx/tts';
import { registerLocalSpeechAdapter, type LocalSpeechAdapter } from './local-models';

export interface SpeechFileHandle {
  offset: number | null;
  size: number | null;
  readBytes(length: number): Promise<Uint8Array>;
  writeBytes(bytes: Uint8Array): Promise<void>;
  close(): void;
}
export interface SpeechOutput {
  uri: string;
  path: string;
  open(): Promise<SpeechFileHandle>;
  remove(): Promise<void>;
}
/** Actual SDK boundary, injectable so cancellation and file safety are tested
 * without pretending that a desktop test process contains a phone engine. */
export interface SherpaRuntime {
  createSTT(options: STTInitializeOptions): Promise<Pick<SttEngine, 'transcribeSamples' | 'destroy'>>;
  createTTS(options: TTSInitializeOptions): Promise<Pick<TtsEngine, 'generateSpeech' | 'getNumSpeakers' | 'destroy'>>;
  convertAudioToWav16k(inputPath: string, outputPath: string): Promise<void>;
  openFile(uri: string): Promise<SpeechFileHandle>;
  output(kind: 'decode' | 'tts'): Promise<SpeechOutput>;
}

const RATE = 16_000;
const CHUNK_FRAMES = RATE * 30;
const MAX_WAV_BYTES = RATE * 2 * 10_800 + 1024 * 1024;
const MAX_TTS_BYTES = 256 * 1024 * 1024;

function aborted(): Error {
  const error = new Error('本机语音任务已取消，原始附件仍保留。');
  error.name = 'AbortError';
  return error;
}
function check(signal?: AbortSignal): void { if (signal?.aborted) throw aborted(); }

/** Local models never accept a URL to another machine. URI decoding is needed
 * because the SDK wants absolute native paths rather than file:// URLs. */
function localPath(value: string, description: string): string {
  if (value.startsWith('/')) {
    if (value.includes('\0')) throw new Error(`${description}路径无效。`);
    return value;
  }
  if (value.startsWith('file:///')) {
    let path: string;
    try { path = decodeURIComponent(value.slice('file://'.length)); }
    catch { throw new Error(`${description}路径编码无效。`); }
    if (!path.includes('\0') && !value.includes('?') && !value.includes('#')) return path;
  }
  throw new Error(`${description}需要本机绝对路径或 file:// URI；局域网服务请使用 HTTP 模型配置。`);
}

function fileUri(path: string): string {
  return `file://${path.split('/').map(segment => encodeURIComponent(segment)).join('/')}`;
}

function rejectOnAbort<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(aborted());
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    // Keep handlers attached after cancellation so a later native rejection
    // cannot become an unhandled promise and cleanup still runs to completion.
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}

async function exact(handle: SpeechFileHandle, size: number): Promise<Uint8Array> {
  const bytes = await handle.readBytes(size);
  if (bytes.length !== size) throw new Error('音频文件不完整，原始附件仍保留。');
  return bytes;
}
function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

/** Parse RIFF chunks rather than assuming FFmpeg always emits a 44-byte header.
 * Only one bounded PCM segment crosses the React Native bridge at a time. */
async function* pcmSegments(handle: SpeechFileHandle, signal?: AbortSignal): AsyncGenerator<number[]> {
  const size = handle.size;
  if (size === null || size < 44 || size > MAX_WAV_BYTES) {
    throw new Error('手机单次转写最多支持 3 小时音频，请分段处理；原始附件仍保留。');
  }
  handle.offset = 0;
  const riff = await exact(handle, 12);
  if (ascii(riff, 0, 4) !== 'RIFF' || ascii(riff, 8, 4) !== 'WAVE') {
    throw new Error('原生解码器没有生成有效 WAV，请重新安装包含 FFmpeg 的开发构建。');
  }
  let formatValid = false;
  for (let chunk = 0; chunk < 1024 && (handle.offset ?? size) + 8 <= size; chunk++) {
    check(signal);
    const header = await exact(handle, 8);
    const tag = ascii(header, 0, 4);
    const length = new DataView(header.buffer, header.byteOffset, header.byteLength).getUint32(4, true);
    const start: number = handle.offset!;
    if (start + length > size) throw new Error('WAV 数据长度无效，原始附件仍保留。');
    if (tag === 'fmt ') {
      if (length < 16 || length > 1024) throw new Error('WAV 格式段无效。');
      const format = await exact(handle, length);
      const view = new DataView(format.buffer, format.byteOffset, format.byteLength);
      formatValid = view.getUint16(0, true) === 1 && view.getUint16(2, true) === 1
        && view.getUint32(4, true) === RATE && view.getUint16(14, true) === 16;
    } else if (tag === 'data') {
      if (!formatValid || length % 2 !== 0 || length === 0 || length > RATE * 2 * 10_800) {
        throw new Error('转写需要 16 kHz 单声道 16-bit PCM WAV，且音频时长不能超过 3 小时。');
      }
      let remaining = length;
      while (remaining > 0) {
        check(signal);
        const bytes = await exact(handle, Math.min(CHUNK_FRAMES * 2, remaining));
        remaining -= bytes.length;
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const samples = new Array<number>(bytes.length / 2);
        for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
        yield samples;
      }
      return;
    }
    handle.offset = start + length + (length % 2);
  }
  throw new Error('WAV 中没有可转写的声音，原始附件仍保留。');
}

function wavHeader(sampleRate: number, bytes: number): Uint8Array {
  const header = new Uint8Array(44);
  const view = new DataView(header.buffer);
  for (const [at, text] of [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']] as const) {
    for (let i = 0; i < text.length; i++) header[at + i] = text.charCodeAt(i);
  }
  view.setUint32(4, bytes + 36, true); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  view.setUint32(40, bytes, true);
  return header;
}

function speechSegments(text: string): string[] {
  const characters = Array.from(text.trim());
  if (!characters.length || characters.length > 6000) throw new Error('本机朗读需要 1 到 6000 个字符，请将长文分段朗读。');
  const segments: string[] = [];
  let offset = 0;
  while (offset < characters.length) {
    let end = Math.min(offset + 120, characters.length);
    if (end < characters.length) {
      for (let i = end - 1; i >= offset + 40; i--) {
        if (/[。！？!?；;，,\s]/u.test(characters[i])) { end = i + 1; break; }
      }
    }
    const segment = characters.slice(offset, end).join('').trim();
    if (segment) segments.push(segment);
    offset = end;
  }
  return segments;
}

export function createSherpaSpeechAdapter(
  loadRuntime: () => Promise<SherpaRuntime> = loadNativeRuntime,
  nativeAvailable: () => Promise<boolean> = hasNativeEngine,
): LocalSpeechAdapter {
  // Both ASR and TTS share one queue to avoid loading several large models.
  // Offline SDK calls cannot be interrupted safely. An aborted caller returns
  // immediately, but this queue remains occupied until the active call exits.
  let queue: Promise<unknown> = Promise.resolve();
  const run = <T>(signal: AbortSignal | undefined, operation: (runtime: SherpaRuntime) => Promise<T>): Promise<T> => {
    const work = queue.then(async () => {
      check(signal);
      if (!await nativeAvailable()) throw new Error('本机尚未安装 sherpa 原生引擎，请使用包含该引擎的开发构建；Expo Go 不支持本机模型。');
      check(signal);
      const runtime = await loadRuntime();
      check(signal);
      return operation(runtime);
    });
    queue = work.catch(() => {});
    return rejectOnAbort(work, signal);
  };
  return {
    available: nativeAvailable,
    transcribe: options => run(options.signal, async runtime => {
      const model = localPath(options.modelPath, '模型目录');
      const source = localPath(options.uri, '音频');
      const output = await runtime.output('decode');
      let handle: SpeechFileHandle | undefined;
      let engine: Awaited<ReturnType<SherpaRuntime['createSTT']>> | undefined;
      try {
        await runtime.convertAudioToWav16k(source, output.path);
        check(options.signal);
        handle = await runtime.openFile(output.uri);
        const language = options.language || 'auto';
        engine = await runtime.createSTT({
          modelPath: { type: 'file', path: model }, modelType: 'auto', preferInt8: true,
          provider: 'cpu', numThreads: 2, debug: false,
          modelOptions: {
            senseVoice: { language, useItn: true },
            ...(language === 'auto' ? {} : { whisper: { language, task: 'transcribe' as const }, funasrNano: { language, itn: true } }),
          },
        });
        const texts: string[] = [];
        for await (const samples of pcmSegments(handle, options.signal)) {
          check(options.signal);
          const result = await engine.transcribeSamples(samples, RATE);
          check(options.signal);
          if (typeof result.text !== 'string') throw new Error('本机语音模型没有返回有效转写文本。');
          if (result.text.trim()) texts.push(result.text.trim());
        }
        return texts.join('\n');
      } finally {
        handle?.close();
        try { if (engine) await engine.destroy(); }
        finally { await output.remove(); }
      }
    }),
    synthesize: options => run(options.signal, async runtime => {
      const model = localPath(options.modelPath, '模型目录');
      const segments = speechSegments(options.text);
      const voice = options.voice?.trim() || '0';
      if (!/^\d+$/.test(voice)) throw new Error('本机 TTS 说话人必须是模型中的数字编号，例如 0。');
      const sid = Number(voice);
      const output = await runtime.output('tts');
      let handle: SpeechFileHandle | undefined;
      let engine: Awaited<ReturnType<SherpaRuntime['createTTS']>> | undefined;
      let complete = false;
      try {
        engine = await runtime.createTTS({ modelPath: { type: 'file', path: model }, modelType: 'auto', provider: 'cpu', numThreads: 2, debug: false });
        check(options.signal);
        const voices = await engine.getNumSpeakers();
        if (!Number.isSafeInteger(sid) || sid >= Math.max(1, voices)) throw new Error(`该模型的说话人编号应在 0 到 ${Math.max(0, voices - 1)} 之间。`);
        handle = await output.open();
        await handle.writeBytes(new Uint8Array(44));
        let rate = 0;
        let bytesWritten = 0;
        for (const segment of segments) {
          check(options.signal);
          const audio = await engine.generateSpeech(segment, { sid, speed: 1 });
          check(options.signal);
          if (!Number.isInteger(audio.sampleRate) || audio.sampleRate < 8000 || audio.sampleRate > 192000 || (rate !== 0 && rate !== audio.sampleRate)) {
            throw new Error('本机 TTS 返回的音频采样率无效或不一致。');
          }
          rate = audio.sampleRate;
          const bytes = new Uint8Array(audio.samples.length * 2);
          if (bytesWritten + bytes.length + 44 > MAX_TTS_BYTES) throw new Error('生成音频超过 256 MiB，请缩短朗读文字。');
          const view = new DataView(bytes.buffer);
          for (let i = 0; i < audio.samples.length; i++) {
            const sample = audio.samples[i];
            if (!Number.isFinite(sample)) throw new Error('本机 TTS 返回了无效音频样本。');
            const clipped = Math.max(-1, Math.min(1, sample));
            view.setInt16(i * 2, Math.round(clipped * (clipped < 0 ? 32768 : 32767)), true);
          }
          await handle.writeBytes(bytes);
          bytesWritten += bytes.length;
        }
        check(options.signal);
        if (!bytesWritten) throw new Error('本机 TTS 没有生成可播放音频。');
        handle.offset = 0;
        await handle.writeBytes(wavHeader(rate, bytesWritten));
        check(options.signal);
        complete = true;
        return output.uri;
      } finally {
        handle?.close();
        try { if (engine) await engine.destroy(); }
        finally { if (!complete || options.signal?.aborted) await output.remove(); }
      }
    }),
  };
}

async function hasNativeEngine(): Promise<boolean> {
  try {
    const { Platform, TurboModuleRegistry } = await import('react-native');
    return ['ios', 'android'].includes(Platform.OS) && TurboModuleRegistry.get('SherpaOnnx') !== null;
  } catch { return false; }
}

let nativeRuntime: Promise<SherpaRuntime> | undefined;
function loadNativeRuntime(): Promise<SherpaRuntime> {
  if (!nativeRuntime) {
    nativeRuntime = (async () => {
      const [stt, tts, audio, fs, crypto] = await Promise.all([
        import('react-native-sherpa-onnx/stt'), import('react-native-sherpa-onnx/tts'),
        import('react-native-sherpa-onnx/audio'), import('expo-file-system'), import('expo-crypto'),
      ]);
      const directory = new fs.Directory(fs.Paths.cache, 'classmemo-speech');
      directory.create({ intermediates: true, idempotent: true });
      return {
        createSTT: stt.createSTT,
        createTTS: tts.createTTS,
        convertAudioToWav16k: audio.convertAudioToWav16k,
        openFile: async (uri: string) => new fs.File(uri).open(fs.FileMode.ReadOnly),
        output: async (kind: 'decode' | 'tts') => {
          const file = new fs.File(directory, `${crypto.randomUUID()}-${kind}.wav`);
          return {
            uri: fileUri(localPath(file.uri, '临时音频')),
            path: localPath(file.uri, '临时音频'),
            open: async () => { file.create(); return file.open(fs.FileMode.ReadWrite); },
            remove: async () => { if (file.exists) file.delete(); },
          };
        },
      };
    })().catch(error => { nativeRuntime = undefined; throw error; });
  }
  return nativeRuntime;
}

// Importing the app's adapter does not load or probe a TurboModule. Native
// bindings are resolved only when local speech is requested in a dev build.
registerLocalSpeechAdapter(createSherpaSpeechAdapter());
