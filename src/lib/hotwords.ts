/**
 * 热词库分词规则(设置→热词库 tab,`HotwordsTab.tsx` 使用)。
 *
 * 必须与 Rust 侧 `src-tauri/src/hotwords.rs` 的 `split_words`/`is_word_delim`
 * 保持同一套分隔符——两侧各自维护一份实现(不是共享代码,Rust/TS 没有共享
 * 运行时),靠双边单测锁住行为一致。
 *
 * pixel-copy 自设计原型的 `commitWords`,
 * 其正则 `/[,,、;;\/\s]+/` ——注意里面两个逗号、两个分号都是半角 ASCII 的
 * 重复字符,不是半角+全角两种;实际唯一分隔符集合是:空格类(`\s`)/
 * 半角逗号(`,`)/顿号(`、`)/半角分号(`;`)/斜杠(`/`)这 5 类。
 */

/** 分隔符集合的正则(不含 `g` 标志,`split` 用不到;每次使用需注意
 * `String.split(RegExp)` 本身不消耗 lastIndex,可以安全复用同一个实例)。 */
const WORD_DELIM_RE = /[\s,、;/]+/;

/**
 * 分词:按分隔符切分,逐词 trim,丢弃空词,按首次出现顺序去重。
 *
 * 必须与 Rust `split_words` 同规则。用于"批量粘贴一次性提交"等不需要保留
 * 未完成尾段的场景;逐字输入时的"提交已完成的词、保留光标处未完成的尾段"
 * 交互态请用 {@link commitFromInput}。
 */
export function splitWords(input: string): string[] {
  const out: string[] = [];
  for (const raw of input.split(WORD_DELIM_RE)) {
    const w = raw.trim();
    if (!w) continue;
    if (!out.includes(w)) out.push(w);
  }
  return out;
}

/**
 * 镜像设计稿 `commitWords(inp, flushAll)` 的 DOM 交互语义:
 * - `flushAll = false`(边输入边分词,`oninput` 触发):最后一段可能还没打完
 *   分隔符,不当作词提交,原样留在输入框里(`rest`)当作下一次输入的开头。
 * - `flushAll = true`(按 Enter,`addWordKey` 触发):不保留尾段,整段都提交
 *   成词(`rest` 恒为空串)。
 *
 * 与 {@link splitWords} 的区别:这里不做跨词去重——去重职责交给调用方
 * (往某个词组的 `words` 数组追加时跳过组内已存在的词,而不是在这个纯函数
 * 里去重,因为它每次只处理"这一次输入事件新产生的若干词",不是整个词组)。
 */
export function commitFromInput(
  value: string,
  flushAll: boolean,
): { words: string[]; rest: string } {
  const parts = value.split(WORD_DELIM_RE);
  const rest = flushAll ? "" : parts.pop() ?? "";
  const words = parts.map((w) => w.trim()).filter(Boolean);
  return { words, rest };
}

/**
 * 粘贴事件专用提交:粘贴内容天然完整——
 * 一次性把粘贴文本里的全部词都提交(含最后一个词),不像逐字输入那样把
 * 最后一段"看起来还没打完"的尾段留在输入框里等下一个分隔符/Enter。
 *
 * 语义上等价于 `commitFromInput(value, true).words`(粘贴 ≈ 强制冲刷全部),
 * 单独导出成一个有名字的入口函数:一是给 `HotwordsTab` 的 `onPaste` 一个
 * 意图清晰的调用点,二是让测试能按"粘贴路径 vs 打字路径"两种行为分别断言,
 * 而不是只在参数字面量(`true`/`false`)上区分。
 */
export function commitPaste(value: string): string[] {
  return commitFromInput(value, true).words;
}
