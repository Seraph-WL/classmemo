import type { Capability, ProviderProfile, ProviderProtocol } from '@classmemo/shared';

export const protocolCapabilities: Record<ProviderProtocol, Capability[]> = {
  'openai-compatible': ['text', 'vision', 'asr', 'tts'],
  anthropic: ['text', 'vision'],
  ollama: ['text', 'vision'],
  doubao: ['asr'],
  'sherpa-onnx': ['asr'],
  'system-tts': ['tts'],
};

export interface ProviderPreset {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  capabilities: Capability[];
  docs: string;
  protocol?: ProviderProtocol;
  options?: Record<string, unknown>;
  voice?: string;
  hint?: string;
}

export const providerPresets: ProviderPreset[] = [
  {
    id: 'deepseek', name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', capabilities: ['text', 'vision'],
    docs: 'https://api-docs.deepseek.com/guides/vision/',
  },
  {
    id: 'qwen', name: '通义千问 · 阿里云百炼',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', capabilities: ['text'],
    docs: 'https://help.aliyun.com/zh/model-studio/qwen-plus',
    hint: '使用百炼 API Key。也可填写控制台给出的业务空间专属兼容地址，密钥与服务地域需一致。',
  },
  {
    id: 'qwen-vl', name: '千问视觉 · 阿里云百炼',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen3-vl-plus', capabilities: ['text', 'vision'],
    docs: 'https://help.aliyun.com/zh/model-studio/qwen-vl-compatible-with-openai',
    hint: '使用百炼 API Key，服务地域须与地址一致。',
  },
  {
    id: 'ark', name: '豆包 · 火山方舟',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: '', capabilities: ['text'],
    docs: 'https://docs.volcengine.com/docs/ark/chat-api?lang=zh',
    hint: '填写方舟控制台已开通的模型 ID 或推理接入点 ID（ep-…）。使用支持图片的接入点时，可勾选视觉识别。',
  },
  {
    id: 'kimi', name: 'Kimi · 月之暗面',
    baseUrl: 'https://api.moonshot.cn/v1', model: 'kimi-k3', capabilities: ['text', 'vision'],
    docs: 'https://platform.kimi.com/docs/guide/kimi-k3-quickstart.md',
    options: { useModelTemperature: true },
  },
  {
    id: 'siliconflow', name: '硅基流动',
    baseUrl: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-V4.1-Flash', capabilities: ['text'],
    docs: 'https://docs.siliconflow.cn/docs/release-notes/overview?release=model-upgrade-deepseek-v41-flash-upgraded-to-deepseek-v41-flash-1017',
    hint: '填写硅基流动模型广场中已开通的完整模型 ID。',
  },
  {
    id: 'openai', name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1', model: 'gpt-5.4-mini', capabilities: ['text', 'vision'],
    docs: 'https://developers.openai.com/api/docs/models/gpt-5.4-mini',
    options: { useModelTemperature: true, useMaxCompletionTokens: true },
  },
  {
    id: 'anthropic', name: 'Anthropic Claude', protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1', model: 'claude-haiku-5-5', capabilities: ['text', 'vision'],
    docs: 'https://platform.claude.com/docs/en/models/haiku-5-5/overview',
    options: { useModelTemperature: true },
  },
  ...['Neon', 'Carbon', 'Argon', 'Hydrogen'].map((variant): ProviderPreset => {
    const model = 'gemini-4-' + variant.toLowerCase();
    return {
      id: model, name: 'Google Gemini 4 ' + variant, model,
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      capabilities: ['text', 'vision'], docs: 'https://aistudio.google.com/docs/models/' + model,
      hint: '使用已开通此模型的 Gemini API 密钥。保存后可以测试连接。',
    };
  }),
  {
    id: 'gemini', name: 'Google Gemini 3.8 Flash',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.8-flash', capabilities: ['text', 'vision'],
    docs: 'https://aistudio.google.com/docs/models/gemini-3.8-flash',
    options: { useModelTemperature: true },
  },
  {
    id: 'openrouter', name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-5.4-mini', capabilities: ['text', 'vision'],
    docs: 'https://openrouter.ai/openai/gpt-5.4-mini',
    options: { useModelTemperature: true, useMaxCompletionTokens: true },
  },
  {
    id: 'doubao-asr', name: '豆包语音识别 · 火山引擎', protocol: 'doubao',
    baseUrl: 'wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async', model: 'bigmodel', capabilities: ['asr'],
    docs: 'https://docs.volcengine.com/docs/doubao-voice/bidirectional-streaming-automatic-speech-recognition-websocket?lang=zh',
    options: { authMode: 'apikey', resourceId: 'volc.seedasr.sauc.duration' },
    hint: '使用豆包语音控制台的 API Key，并按所开通的服务确认高级配置中的资源 ID。',
  },
  {
    id: 'openai-asr', name: 'OpenAI 语音转写',
    baseUrl: 'https://api.openai.com/v1', model: 'gpt-transcribe', capabilities: ['asr'],
    docs: 'https://developers.openai.com/api/docs/guides/speech-to-text',
  },
  {
    id: 'siliconflow-tts', name: '硅基流动 · 语音朗读',
    baseUrl: 'https://api.siliconflow.cn/v1', model: 'FunAudioLLM/CosyVoice2-0.5B', capabilities: ['tts'],
    docs: 'https://docs.siliconflow.cn/docs/api/audio-speech-post',
    voice: 'FunAudioLLM/CosyVoice2-0.5B:alex',
  },
  {
    id: 'ollama', name: 'Ollama 本地模型', protocol: 'ollama',
    baseUrl: 'http://127.0.0.1:11434', model: 'qwen2.5:7b', capabilities: ['text'],
    docs: 'https://ollama.com/library/qwen2.5:7b',
    hint: '请填写已在本机 Ollama 安装的模型名。',
  },
];

export function presetProfile(preset: ProviderPreset, id: string): ProviderProfile {
  return {
    id,
    name: preset.name,
    location: preset.protocol === 'ollama' ? 'local' : 'cloud',
    protocol: preset.protocol || 'openai-compatible',
    baseUrl: preset.baseUrl,
    model: preset.model,
    capabilities: [...preset.capabilities],
    enabled: true,
    defaults: [],
    ...(preset.voice ? { voice: preset.voice } : {}),
    ...(preset.options ? { options: { ...preset.options } } : {}),
  };
}
