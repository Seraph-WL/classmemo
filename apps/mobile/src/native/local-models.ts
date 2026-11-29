/** A development-build adapter may register a real native engine. Expo Go
 * never claims that desktop sherpa binaries are available on the phone. */
export interface LocalSpeechAdapter {
  available(): Promise<boolean>;
  transcribe(options: {
    uri: string;
    modelPath: string;
    language?: string;
    signal?: AbortSignal;
  }): Promise<string>;
  synthesize?(options: {
    text: string;
    modelPath: string;
    voice?: string;
    signal?: AbortSignal;
  }): Promise<string>;
}
let speech: LocalSpeechAdapter | undefined;
export function registerLocalSpeechAdapter(adapter: LocalSpeechAdapter): void {
  speech = adapter;
}
export async function localSpeech(): Promise<LocalSpeechAdapter> {
  if (!speech || !(await speech.available()))
    throw new Error(
      "本机尚未安装手机原生语音引擎。请安装包含原生适配器的开发构建，或选择已配置的HTTP语音服务。",
    );
  return speech;
}
