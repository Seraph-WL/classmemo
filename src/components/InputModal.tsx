// 应用内输入弹窗,取代 `window.prompt()`——Tauri 的 macOS WKWebView 没有实现
// prompt 的文本输入面板委托(只实现了 alert/confirm),调用 `prompt()`
// 不弹任何输入框、直接同步返回 `null`,导致所有依赖它的"新增"按钮点击后
// 静默无反应(`if (!name?.trim()) return` 直接短路)。`tauri-plugin-dialog`
// 只有 ask/confirm/message/文件选择,没有文本输入 prompt,不能直接替代。
// `alert()` 能正常弹出,不受影响、无需改动。
//
// 样式全部走【内联 style + theme.css 的 CSS 变量】(`var(--surface)` 等,
// 定义于 src/theme.css `:root`/暗色块),不依赖 main.css/panel.css 里的任何
// class——主窗口(Shell.tsx → main.css)与面板窗口(PanelWindow.tsx →
// panel.css)是两个独立 webview,各自一份 CSS、互不引用(main.css 顶部
// 原有的 `.modal-mask`/`.modal` 弹层就是主窗口专属,面板窗口没有对应类)。
// 只有 theme.css 的变量在两个 webview 里都生效,内联样式因此是唯一能让本
// 组件在两个窗口都正确显示、且自动适配明暗主题的写法。
//
// 面板窗口专属约束(务必保留,勿改成 React portal 挂到 document.body):
// 面板原生窗口本身是 420x560、无边框、完全透明,`.panel-card` 才是那张可见
// 的圆角卡片——四角以外是真透明,直接透出桌面(见 panel.css 顶部长注释)。
// `.panel-card` 用 `-webkit-mask-image` 强制 WebKit 走"带遮罩的合成裁切
// 路径",这样它自身背景 + **所有(含合成)子层**都能被 border-radius 可靠
// 裁进圆角——包括本组件这种带 box-shadow(触发合成)的浮层。前提是本组件
// 必须是 `.panel-card` 的 **DOM 后代**(PanelWindow.tsx 把它渲染在
// `.panel-card` 内部,而不是作为同级/portal 逃逸出去);否则这层半透明黑色
// 遮罩会以方形边界画出来,盖住本该透明的四个圆角,复现文件顶部注释描述过的
// "白色方角"一类 WebKit 裁切 bug。主窗口没有这层顾虑(普通矩形窗口),渲染
// 在页面组件树里的任意位置皆可,`position: fixed` 直接铺满整个应用窗口。
import { useEffect, useRef, useState } from "react";
import { isBlankInput } from "../lib/inputValidation";
import Select from "./Select";

export type InputModalOption = { value: string; label: string };

export type InputModalProps = {
  title: string;
  placeholder?: string;
  initialValue?: string;
  /** 默认 "确定"。 */
  submitLabel?: string;
  /** 传了(且非空数组)则渲染 `<select>`(如「加入班级」从既有班级里选),
   * 否则渲染文本 `<input>`。 */
  options?: InputModalOption[];
  /** 文本模式下允许提交空值(trim 后为空也不禁用「确定」)——如编辑备注,
   * 老师应该能把备注清空。默认 false(沿用原有「空值禁用提交」行为,如
   * 改名/新建班级等姓名/名称类输入)。仅影响文本模式,select 模式始终有值。 */
  allowBlank?: boolean;
  /** 文本模式下已 trim;select 模式下就是选中的 option.value。 */
  onSubmit: (value: string) => void;
  onClose: () => void;
};

export default function InputModal({
  title,
  placeholder,
  initialValue = "",
  submitLabel = "确定",
  options,
  allowBlank = false,
  onSubmit,
  onClose,
}: InputModalProps) {
  const isSelect = !!options && options.length > 0;
  const [value, setValue] = useState(() => (isSelect ? initialValue || options![0].value : initialValue));
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isSelect) inputRef.current?.focus();
    // 仅挂载时聚焦一次;isSelect 在本组件生命周期内不会变化(由传入的
    // options 是否非空一次性决定)。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const disabled = !isSelect && !allowBlank && isBlankInput(value);

  const submit = () => {
    if (disabled) return;
    onSubmit(isSelect ? value : value.trim());
  };

  return (
    <div style={styles.mask} onClick={onClose}>
      <div style={styles.card} onClick={(e) => e.stopPropagation()}>
        <h3 style={styles.title}>{title}</h3>
        {isSelect ? (
          <Select autoFocus value={value} onChange={setValue} options={options!} />
        ) : (
          <input
            ref={inputRef}
            type="text"
            style={styles.input}
            value={value}
            placeholder={placeholder}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submit();
            }}
          />
        )}
        <div style={styles.foot}>
          <button
            type="button"
            style={disabled ? { ...styles.btnPrimary, ...styles.btnDisabled } : styles.btnPrimary}
            disabled={disabled}
            onClick={submit}
          >
            {submitLabel}
          </button>
          <button type="button" style={styles.btnQuiet} onClick={onClose}>
            取消
          </button>
        </div>
      </div>
    </div>
  );
}

// 视觉基准:main.css 的 `.modal-mask`/`.modal`/`.modal h3`/`.modal-foot`/
// `.text-input`/`.btn-primary`/`.btn-quiet`(本组件此前
// 用了一套自成一体的内联尺寸/圆角/字号,和主窗口既有弹层观感不一致)。这里
// 把数值改成与那套类逐项对齐的内联写法——仍然是内联 + 主题变量(见文件顶部
// 注释:两个 webview 各自一份 CSS、不能依赖 main.css 的 class),只是「抄的
// 参照物」从随手定的数值换成了 main.css 弹层类的真实数值。
// select 模式(如「加入班级」)原先在此手写了一份原生 <select> 的 data-uri
// 箭头样式;已换成浮层基座的 `<Select>`(components/Select.tsx,Radix headless
// 封装,见该文件顶部注释),视觉(边框/圆角/箭头/勾选态)由它自带的 CSS 统一
// 管理,不再需要本文件单独维护箭头 svg。

const styles: Record<string, React.CSSProperties> = {
  mask: {
    position: "fixed",
    inset: 0,
    background: "rgba(20, 27, 24, 0.35)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 60,
  },
  card: {
    boxSizing: "border-box",
    background: "var(--surface)",
    border: "1px solid var(--line)",
    borderRadius: 14,
    padding: "20px 22px",
    width: 380,
    maxWidth: "calc(100% - 32px)",
    boxShadow: "0 12px 40px rgba(0, 0, 0, 0.22)",
    fontFamily: "var(--sans)",
  },
  title: {
    fontFamily: "var(--serif)",
    fontSize: 16,
    fontWeight: 700,
    color: "var(--ink)",
    marginBottom: 10,
  },
  input: {
    boxSizing: "border-box",
    width: "100%",
    background: "var(--surface-2)",
    border: "1px solid var(--line)",
    borderRadius: 10,
    padding: "10px 12px",
    fontFamily: "var(--sans)",
    fontSize: 13,
    color: "var(--ink)",
    outline: "none",
  },
  foot: {
    display: "flex",
    justifyContent: "flex-end",
    gap: 8,
    marginTop: 16,
  },
  btnPrimary: {
    border: "none",
    borderRadius: 9,
    padding: "8px 16px",
    fontFamily: "var(--sans)",
    fontSize: 13,
    fontWeight: 500,
    cursor: "pointer",
    background: "var(--teal)",
    color: "#fff",
  },
  btnDisabled: {
    opacity: 0.55,
    cursor: "not-allowed",
  },
  btnQuiet: {
    border: "1px solid var(--line)",
    borderRadius: 9,
    padding: "8px 16px",
    fontFamily: "var(--sans)",
    fontSize: 13,
    fontWeight: 500,
    cursor: "pointer",
    background: "transparent",
    color: "var(--ink-2)",
  },
};
