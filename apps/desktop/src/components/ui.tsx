import {
  cloneElement,
  createElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type ReactNode,
  type RefObject,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import {
  AlertCircle,
  Check,
  ChevronRight,
  LoaderCircle,
  Search,
  X,
  type LucideIcon,
} from "lucide-react";

export function Button({
  children,
  icon: Icon,
  tone = "default",
  small,
  busy,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon?: LucideIcon;
  tone?: "default" | "primary" | "ghost" | "soft" | "danger";
  small?: boolean;
  busy?: boolean;
}) {
  return (
    <button
      type="button"
      {...props}
      disabled={props.disabled || busy}
      className={`button ${tone} ${small ? "small" : ""} ${className}`}
      aria-busy={busy || undefined}
    >
      {busy ? <LoaderCircle className="spinner" /> : Icon ? <Icon /> : null}
      {children}
    </button>
  );
}
export function IconButton({
  icon: Icon,
  label,
  danger,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: LucideIcon;
  label: string;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      {...props}
      className={`icon-button ${danger ? "danger" : ""} ${props.className || ""}`}
      aria-label={label}
      title={label}
    >
      <Icon />
    </button>
  );
}
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {description && <p className="page-description">{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}
export function Panel({
  title,
  action,
  children,
  className = "",
  padded,
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  padded?: boolean;
}) {
  return (
    <section className={`panel ${padded ? "padded" : ""} ${className}`}>
      {title && (
        <div className="panel-header">
          <h2>{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}
export function Badge({
  children,
  tone = "",
}: {
  children: ReactNode;
  tone?: string;
}) {
  return <span className={`badge ${tone}`}>{children}</span>;
}
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  compact,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={`empty-state ${compact ? "compact" : ""}`}>
      <div className="empty-icon">
        <Icon />
      </div>
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {action}
    </div>
  );
}
export function Loading({ label = "正在读取本地数据…" }: { label?: string }) {
  return (
    <div className="loading" role="status">
      <LoaderCircle className="spinner" size={17} />
      {label}
    </div>
  );
}
export function InlineError({
  error,
  retry,
}: {
  error?: string | null;
  retry?: () => void;
}) {
  return error ? (
    <div className="inline-error" role="alert">
      <AlertCircle />
      <span className="grow">{error}</span>
      {retry && (
        <Button small onClick={retry}>
          重试
        </Button>
      )}
    </div>
  ) : null;
}
export function ResourceBody<T extends { items: readonly unknown[] }>({ resource, children, loadingLabel }: {
  resource: { data?: T; loading: boolean; error: string; reload: () => void };
  children: (data: T) => ReactNode;
  loadingLabel?: string;
}) {
  const { data, loading, error, reload } = resource;
  const canShowData = data !== undefined && (data.items.length > 0 || (!loading && !error));
  return <>
    <InlineError error={error && (data?.items.length ? "显示上次读取的内容。本次刷新失败。" + error : error)} retry={reload} />
    {canShowData ? children(data) : !error && <Loading label={loadingLabel} />}
  </>;
}

export function FilteredEmpty({ title, description, resetLabel = "清除搜索", onReset, focusTarget }: {
  title: string; description?: string; resetLabel?: string; onReset: () => void; focusTarget: RefObject<HTMLInputElement | null>;
}) {
  return <EmptyState compact icon={Search} title={title}
    description={description}
    action={<Button small onClick={() => { onReset(); focusTarget.current?.focus(); }}>{resetLabel}</Button>} />;
}
export function SelectValue() {
  return typeof window !== "undefined" && "HTMLSelectedContentElement" in window
    ? <button type="button">{createElement("selectedcontent")}</button>
    : null;
}

export function Field({
  label,
  hint,
  children,
  className = "",
  htmlFor,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  className?: string;
  htmlFor?: string;
}) {
  const labelId = useId();
  let control = children;
  if (isValidElement<SelectHTMLAttributes<HTMLSelectElement>>(children) && children.type === "select") {
    const props = children.props;
    const labelProps = props["aria-label"] || props["aria-labelledby"] ? {} : { "aria-labelledby": labelId };
    control = props.multiple || (props.size ?? 0) > 1
      ? cloneElement(children, labelProps)
      : cloneElement(children, labelProps, <SelectValue />, props.children);
  } else if (isValidElement<TextareaHTMLAttributes<HTMLTextAreaElement>>(children) && children.type === "textarea") {
    // A prefilled textarea contributes text nodes to a wrapping label. Give
    // it the same stable accessible name before and after bringing back a draft.
    if (!children.props["aria-label"] && !children.props["aria-labelledby"]) {
      control = cloneElement(children, { "aria-labelledby": labelId });
    }
  }
  return (
    <div className={`field ${className}`}>
      <label className="field-control" htmlFor={htmlFor}>
        <span className="field-label" id={labelId}>{label}</span>
        {control}
      </label>
      {hint && <span className="field-hint">{hint}</span>}
    </div>
  );
}
export function SearchField({
  inputRef,
  value,
  onChange,
  placeholder = "搜索…",
  label = "搜索",
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  label?: string;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  return (
    <div className="search-field">
      <Search />
      <input ref={inputRef}
        type="search"
        aria-label={label}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}
export { Pagination } from "./Pagination";
export function Tabs<T extends string>({
  options,
  value,
  onChange,
  label = "页面视图",
}: {
  options: { id: T; label: string; count?: number }[];
  value: T;
  onChange: (id: T) => void;
  label?: string;
}) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {options.map((option, index) => (
        <button
          type="button"
          role="tab"
          aria-selected={value === option.id}
          tabIndex={value === option.id ? 0 : -1}
          onKeyDown={event => {
            if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
            let next: number;
            switch (event.key) {
              case "ArrowLeft": next = (index + options.length - 1) % options.length; break;
              case "ArrowRight": next = (index + 1) % options.length; break;
              case "Home": next = 0; break;
              case "End": next = options.length - 1; break;
              default: return;
            }
            event.preventDefault();
            event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
            onChange(options[next].id);
          }}
          className={`tab ${value === option.id ? "active" : ""}`}
          key={option.id}
          onClick={() => onChange(option.id)}
        >
          {option.label}
          {option.count !== undefined ? ` · ${option.count}` : ""}
        </button>
      ))}
    </div>
  );
}
export function TextLink({
  children,
  onClick,
}: {
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button type="button" className="text-button" onClick={onClick}>
      {children}
      <ChevronRight />
    </button>
  );
}
export function CheckButton({
  checked,
  onClick,
  label,
  disabled,
}: {
  checked: boolean;
  onClick: () => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={`check-button ${checked ? "checked" : ""}`}
      aria-label={label}
      aria-pressed={checked}
      onClick={onClick}
      disabled={disabled}
    >
      {checked && <Check />}
    </button>
  );
}

// Editors and their confirmation dialogs can live in different workbench shadow roots.
const openDialogs: HTMLElement[] = [];
let previousOverflow = "";

function deepActiveElement(): HTMLElement | null {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  return element instanceof HTMLElement ? element : null;
}

function dialogControls(node: HTMLElement) {
  const selector = 'button:enabled:not(select > button), input:enabled:not([type="hidden"]), textarea:enabled, select:enabled, a[href], details > summary:first-of-type, audio[controls], video[controls], [tabindex]';
  return Array.from(node.querySelectorAll<HTMLElement>(selector)).filter(el =>
    el.tabIndex >= 0 && !el.closest('[hidden], [inert], [aria-hidden="true"]') &&
    (!el.checkVisibility || el.checkVisibility({ visibilityProperty: true })));
}

export function Dialog({
  title,
  subtitle,
  children,
  footer,
  onClose,
  wide,
  narrow,
  nested = false,
  busy = false,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  wide?: boolean;
  narrow?: boolean;
  nested?: boolean;
  busy?: boolean;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const root = node.getRootNode() as Document | ShadowRoot;
    const previous = deepActiveElement();
    if (!openDialogs.length) previousOverflow = document.body.style.overflow;
    openDialogs.push(node);
    document.body.style.overflow = "hidden";
    const controls = dialogControls(node);
    const first = controls.find(el => el.matches('.modal-body input, .modal-body textarea, .modal-body select'))
      || controls.find(el => el.closest('.modal-footer')) || controls[0] || node;
    first.focus({ preventScroll: true });
    const handle = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || openDialogs.at(-1) !== node) return;
      // A date picker inside the editor owns its own Escape and Tab behavior.
      const innerDialog = event.composedPath().find(el => el instanceof Element && el.matches('[role="dialog"]'));
      if (innerDialog && innerDialog !== node) return;
      if (event.key === "Escape" && !busyRef.current) {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
      }
      if (event.key === "Tab") {
        const nodes = dialogControls(node);
        const active = deepActiveElement();
        const outside = !active || !nodes.includes(active);
        if (outside || (event.shiftKey ? active === nodes[0] : active === nodes.at(-1))) {
          event.preventDefault();
          (event.shiftKey ? nodes.at(-1) || node : nodes[0] || node).focus();
        }
      }
    };
    root.addEventListener("keydown", handle as EventListener);
    // Disabling a focused form field can move focus to the document body.
    if (root !== document) document.addEventListener("keydown", handle);
    return () => {
      root.removeEventListener("keydown", handle as EventListener);
      if (root !== document) document.removeEventListener("keydown", handle);
      const wasTop = openDialogs.at(-1) === node;
      openDialogs.splice(openDialogs.indexOf(node), 1);
      if (!openDialogs.length) document.body.style.overflow = previousOverflow;
      if (wasTop && previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div
      className={`modal-backdrop ${nested ? "nested" : ""}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        className={`modal ${wide ? "wide" : ""} ${narrow ? "narrow" : ""}`}
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-busy={busy || undefined}
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className="modal-header">
          <div>
            <h2 id={titleId}>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <IconButton
            icon={X}
            label="关闭面板"
            disabled={busy}
            onClick={onClose}
          />
        </header>
        <div className="modal-body"><fieldset disabled={busy} style={{ display: "contents" }}>{children}</fieldset></div>
        {footer && <footer className="modal-footer"><fieldset disabled={busy} style={{ display: "contents" }}>{footer}</fieldset></footer>}
      </div>
    </div>
  );
}
