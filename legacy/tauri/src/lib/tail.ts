// 事件语义(与后端契约一致):
// - asr:final = 累计已确认全文,全量替换(finalText 单值状态)。
// - asr:partial = 未确认尾部,拼接在 finalText 之后显示。
export function mergeTranscript(finalText: string, partial: string): string {
  return finalText + partial;
}

/**
 * 尾部跟随——录音条是固定宽度的单行胶囊,文本填满一行后必须
 * 始终露出最新的尾部(旧文左侧裁剪),而不是被裁掉刚说出的新内容。
 *
 * 原实现(`.strip-root .text span { margin-left: auto }`)在文字比容器窄时
 * 确实靠右对齐,但一旦文字变宽超过容器,margin-left:auto 的可用空间
 * (容器宽 − 内容宽)变成负数——auto margin 不能是负值,浏览器把它按 0
 * 处理,于是 span 从容器左边缘起排,溢出的部分在右侧被 `overflow: hidden`
 * 裁掉。视觉效果正好反了:一直看得到最早说的话(头部),刚说的新内容
 * (尾部)反而被裁掉。
 *
 * 常见做法是转写区在内容溢出单行上限后切换成多行 wrap + 固定高度 +
 * `overflow-hidden`,每次内容变化都执行 `el.scrollTop = el.scrollHeight`——
 * 把滚动位置钉在底部,让最新一行始终可见,旧行从顶部溢出被裁掉(顶部再叠
 * 一层渐隐 mask 提示"上面还有内容")。这是"滚动位置钉在内容末端"的技巧,
 * 不依赖 flex 的 auto margin。
 *
 * 录音条是固定宽度单行(不能切换成多行 wrap),所以这里采一个直接的水平
 * 版本:把 `.text` 容器变成一个 `overflow-x: hidden` 的滚动容器,每次文本
 * 变化后把 `scrollLeft` 钉到 [`tailScrollLeft`] 算出的位置——水平方向上
 * 等价于垂直版的 `scrollTop = scrollHeight`。
 *
 * 这个函数本身是纯计算(给 DOM 布局量,不摸 DOM),方便不依赖 jsdom 布局
 * 就单测覆盖;真正的 DOM 赋值发生在 `StripWindow.tsx` 的
 * `useLayoutEffect` 里(`useLayoutEffect` 而不是 `useEffect`——在浏览器
 * 绘制前同步纠正滚动位置,避免先闪一帧"头部可见"再跳到尾部的抖动)。
 *
 * @param scrollWidth 内容整体宽度(`el.scrollWidth`)。
 * @param clientWidth 可视区宽度(`el.clientWidth`)。
 * @returns 应赋给 `el.scrollLeft` 的值——内容比容器窄或相等时为 `0`
 *   (从左端开始显示即为全部内容,谈不上裁剪);内容更宽时为溢出量
 *   (`scrollWidth - clientWidth`),把视口钉在内容的最右端,让尾部
 *   (最新文字)对齐容器右边缘、旧文字从左侧滚出可视区。
 */
export function tailScrollLeft(scrollWidth: number, clientWidth: number): number {
  return Math.max(0, scrollWidth - clientWidth);
}
