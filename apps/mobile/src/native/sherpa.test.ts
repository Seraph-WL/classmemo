import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createSherpaSpeechAdapter, type SherpaRuntime, type SpeechFileHandle } from './sherpa';

function wave(frames: number): Uint8Array {
  const bytes = new Uint8Array(44 + frames * 2);
  const view = new DataView(bytes.buffer);
  for (const [at, value] of [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']] as const) {
    for (let i = 0; i < value.length; i++) bytes[at + i] = value.charCodeAt(i);
  }
  view.setUint32(4, bytes.length - 8, true); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true); view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  view.setUint32(40, frames * 2, true);
  for (let i = 0; i < frames; i++) view.setInt16(44 + i * 2, 16384, true);
  return bytes;
}
function fixture(input = wave(16000)) {
  const files = new Map<string, Uint8Array>([['file:///cache/decode.wav', input]]);
  const calls: Array<{ method: string; args?: unknown }> = [];
  let decodeResult = async () => '实际模型输出';
  let destroyed = 0;
  const handle = (uri: string): SpeechFileHandle => ({
    offset: 0,
    get size() { return files.get(uri)?.length ?? 0; },
    readBytes: async function(length) {
      calls.push({ method: 'read', args: length });
      const bytes = files.get(uri)!.slice(this.offset!, this.offset! + length);
      this.offset! += bytes.length; return bytes;
    },
    writeBytes: async function(bytes) {
      const old = files.get(uri) ?? new Uint8Array();
      const updated = new Uint8Array(Math.max(old.length, this.offset! + bytes.length));
      updated.set(old); updated.set(bytes, this.offset!); this.offset! += bytes.length; files.set(uri, updated);
    },
    close() { calls.push({ method: 'close', args: uri }); },
  });
  const runtime: SherpaRuntime = {
    createSTT: async options => {
      calls.push({ method: 'createSTT', args: options });
      return {
        transcribeSamples: async (samples, sampleRate) => {
          calls.push({ method: 'transcribe', args: { length: samples.length, first: samples[0], sampleRate } });
          return { text: await decodeResult(), tokens: [], timestamps: [], durations: [], lang: '', emotion: '', event: '' };
        },
        destroy: async () => { destroyed++; },
      };
    },
    createTTS: async options => {
      calls.push({ method: 'createTTS', args: options });
      return {
        generateSpeech: async (text, options) => { calls.push({ method: 'synthesize', args: { text, options } }); return { sampleRate: 16000, samples: [0.5, -0.5, 1, -1] }; },
        getNumSpeakers: async () => 2,
        destroy: async () => { destroyed++; },
      };
    },
    convertAudioToWav16k: async (inputPath, outputPath) => { calls.push({ method: 'convert', args: { inputPath, outputPath } }); },
    openFile: async uri => handle(uri),
    output: async kind => ({ uri: `file:///cache/${kind}.wav`, path: `/cache/${kind}.wav`, open: async () => handle(`file:///cache/${kind}.wav`), remove: async () => { files.delete(`file:///cache/${kind}.wav`); } }),
  };
  return { runtime, calls, files, destroyed: () => destroyed, setDecode: (operation: () => Promise<string>) => { decodeResult = operation; } };
}

test('on-device ASR uses real SDK file configuration and bounded 30-second PCM segments', async () => {
  const state = fixture(wave(16000 * 61));
  const adapter = createSherpaSpeechAdapter(async () => state.runtime, async () => true);
  const text = await adapter.transcribe({ uri: 'file:///private/lesson%20one.m4a', modelPath: 'file:///private/SenseVoice%20model', language: 'zh' });
  assert.equal(text, '实际模型输出\n实际模型输出\n实际模型输出');
  assert.deepEqual(state.calls.find(c => c.method === 'convert')?.args, { inputPath: '/private/lesson one.m4a', outputPath: '/cache/decode.wav' });
  const options = state.calls.find(c => c.method === 'createSTT')!.args as Record<string, unknown>;
  assert.deepEqual(options.modelPath, { type: 'file', path: '/private/SenseVoice model' });
  assert.equal(options.debug, false);
  assert.deepEqual(state.calls.filter(c => c.method === 'transcribe').map(c => c.args), [
    { length: 480000, first: 0.5, sampleRate: 16000 },
    { length: 480000, first: 0.5, sampleRate: 16000 },
    { length: 16000, first: 0.5, sampleRate: 16000 },
  ]);
  assert.equal(state.destroyed(), 1);
  assert.equal(state.files.has('file:///cache/decode.wav'), false);
});

test('on-device TTS emits a playable WAV file URI and validates speaker IDs', async () => {
  const state = fixture();
  const adapter = createSherpaSpeechAdapter(async () => state.runtime, async () => true);
  assert.equal(await adapter.synthesize!({ text: '请检查解题过程。', modelPath: '/private/vits', voice: '1' }), 'file:///cache/tts.wav');
  const audio = state.files.get('file:///cache/tts.wav')!;
  assert.equal(new TextDecoder().decode(audio.slice(0, 4)), 'RIFF');
  assert.equal(new DataView(audio.buffer).getUint32(24, true), 16000);
  assert.equal(new DataView(audio.buffer).getUint32(40, true), 8);
  assert.equal(new DataView(audio.buffer).getInt16(44, true), 16384);
  assert.equal(new DataView(audio.buffer).getInt16(50, true), -32768);
  assert.equal(state.destroyed(), 1);
  await assert.rejects(adapter.synthesize!({ text: 'test', modelPath: '/private/vits', voice: '99' }), /说话人/);
});

test('cancellation rejects immediately but retains the native queue until inference and destruction finish', async () => {
  const state = fixture();
  let finish!: (text: string) => void;
  const pending = new Promise<string>(resolve => { finish = resolve; });
  state.setDecode(() => pending);
  const adapter = createSherpaSpeechAdapter(async () => state.runtime, async () => true);
  const controller = new AbortController();
  const first = adapter.transcribe({ uri: '/source.wav', modelPath: '/model', signal: controller.signal });
  while (!state.calls.some(c => c.method === 'transcribe')) await new Promise(resolve => setTimeout(resolve, 1));
  controller.abort();
  await assert.rejects(first, { name: 'AbortError' });
  assert.equal(state.destroyed(), 0, 'destroy must not race an active native decoder');
  const second = adapter.synthesize!({ text: '下一段', modelPath: '/tts-model' });
  await new Promise(resolve => setTimeout(resolve, 1));
  assert.equal(state.calls.some(c => c.method === 'createTTS'), false);
  finish('取消后的迟到结果');
  await second;
  assert.equal(state.destroyed(), 2);
});

test('unavailable engines and network model paths never pretend to run locally', async () => {
  const state = fixture();
  const unavailable = createSherpaSpeechAdapter(async () => state.runtime, async () => false);
  assert.equal(await unavailable.available(), false);
  await assert.rejects(unavailable.transcribe({ uri: '/source.wav', modelPath: '/model' }), /原生|开发构建/);
  const adapter = createSherpaSpeechAdapter(async () => state.runtime, async () => true);
  await assert.rejects(adapter.transcribe({ uri: '/source.wav', modelPath: 'http://192.168.1.2/models' }), /本机|模型目录/);
  assert.equal(state.calls.length, 0);
});
