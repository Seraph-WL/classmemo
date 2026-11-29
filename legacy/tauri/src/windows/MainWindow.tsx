// MainWindow 从单页凭据表单重构为工作台外壳,实现搬到 main/Shell.tsx
// (左导航 + 设置 Tab 骨架 + 主题三档)。这里保留一个薄的 re-export,main.tsx 的
// 路由(`import MainWindow from "./windows/MainWindow"`)不用改。
export { default } from "./main/Shell";
