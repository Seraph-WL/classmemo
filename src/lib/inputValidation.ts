// InputModal(src/components/InputModal.tsx)的提交校验规则,抽成纯函数
// 便于不依赖 DOM/组件测试环境的单测覆盖(项目未接入 jsdom/testing-library,
// 见 InputModal.tsx 顶部注释)。文本模式下 trim 后为空即视为空值、禁用提交。
export function isBlankInput(value: string): boolean {
  return value.trim().length === 0;
}
