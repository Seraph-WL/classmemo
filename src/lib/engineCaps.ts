/**
 * 引擎能力矩阵:从 `AsrTab.tsx` 抽出、
 * 与 `HotwordsTab.tsx` 共享的单一数据源——此前矩阵只存在于 AsrTab 内部,
 * 若热词库页要判断"当前引擎是否支持热词"再抄一份会导致两处独立维护、
 * 迟早走形不同步(某次改矩阵改了一半)。
 *
 * 顺序/取值原样照抄 `registry.json` 的 `capabilities`(流式输出/热词库/
 * 自动标点/数字格式化):
 *
 * | 模型 | 流式输出 | 热词库 | 自动标点 | 数字格式化 |
 * |---|---|---|---|---|
 * | 豆包 doubao-streaming | ✓ | ✓ | ✓ | ✓ |
 * | SenseVoice            | ✗ | ✗ | ✗ | ✗ |
 * | Zipformer 流式中英    | ✓ | ✓ | ✗ | ✗ |
 * | Zipformer 流式中文    | ✓ | ✓ | ✗ | ✗ |
 * | FunASR-Nano           | ✗ | ✓ | ✓ | ✓ |
 * | Qwen3-ASR-0.6B        | ✗ | ✓ | ✓ | ✗ |
 *
 * key = `asr_engine` 取值(= `ModelStatusDto.kind`,豆包例外——云端引擎无
 * 模型条目)。
 */
export const CAP_LABELS = ["流式输出", "热词库", "自动标点", "数字格式化"];

export const CAPS: Record<string, boolean[]> = {
  doubao: [true, true, true, true],
  sense_voice: [false, false, false, false],
  zipformer: [true, true, false, false],
  zipformer_zh: [true, true, false, false],
  funasr_nano: [false, true, true, true],
  qwen3_asr: [false, true, true, false],
};

/** `CAPS[engine]` 数组里"热词库"那一项的下标,对应 `CAP_LABELS[1]`。 */
const HOTWORD_CAP_INDEX = 1;

/**
 * 引擎展示名——与 AsrTab 豆包卡的硬编码文案 / `src-tauri/src/models.rs`
 * 的 `display_name` 字面量逐字一致。仅提示条文案("当前引擎「…」不
 * 支持热词")需要按引擎取值生成展示名,其余页面各自已有展示名来源(本地
 * 模型列表 / JSX 硬编码),不必迁移到这里。
 */
export const ENGINE_DISPLAY_NAMES: Record<string, string> = {
  doubao: "豆包 ASR",
  sense_voice: "SenseVoice 多语言",
  zipformer: "Zipformer 流式中英双语",
  zipformer_zh: "Zipformer 流式中文",
  funasr_nano: "FunASR-Nano 中英日三语",
  qwen3_asr: "Qwen3 ASR 多语言",
};

/** 该引擎是否支持热词。取值不在矩阵里(理论上不该发生,
 * 兜底按"支持"处理,避免因未知引擎误报不支持而吓唬用户)。 */
export function supportsHotwords(engine: string): boolean {
  const caps = CAPS[engine];
  if (!caps) return true;
  return caps[HOTWORD_CAP_INDEX] ?? true;
}

/** 引擎展示名,取不到时原样返回引擎取值兜底(不应发生)。 */
export function engineDisplayName(engine: string): string {
  return ENGINE_DISPLAY_NAMES[engine] ?? engine;
}
