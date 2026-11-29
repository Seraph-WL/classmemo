import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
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
  description: string;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={`empty-state ${compact ? "compact" : ""}`}>
      <div className="empty-icon">
        <Icon />
      </div>
      <h3>{title}</h3>
      <p>{description}</p>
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
  const select = isValidElement<{ "aria-label"?: string; "aria-labelledby"?: string }>(children)
    && children.type === "select" && !children.props["aria-label"] && !children.props["aria-labelledby"];
  return (
    <div className={`field ${className}`}>
      <label className="field-control" htmlFor={htmlFor}>
        <span className="field-label" id={labelId}>{label}</span>
        {select ? cloneElement(children, { "aria-labelledby": labelId }) : children}
      </label>
      {hint && <span className="field-hint">{hint}</span>}
    </div>
  );
}
export function SearchField({
  value,
  onChange,
  placeholder = "搜索…",
  label = "搜索",
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  label?: string;
}) {
  return (
    <div className="search-field">
      <Search />
      <input
        type="search"
        aria-label={label}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}
export function Pagination({
  page,
  total,
  pageSize = 30,
  onChange,
}: {
  page: number;
  total: number;
  pageSize?: number;
  onChange: (page: number) => void;
}) {
  if (!total) return null;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="pagination">
      <span>
        共 {total} 项 · 第 {page + 1} / {pages} 页
      </span>
      <div className="button-group">
        <IconButton
          icon={ArrowLeft}
          label="上一页"
          disabled={page <= 0}
          onClick={() => onChange(page - 1)}
        />
        <IconButton
          icon={ArrowRight}
          label="下一页"
          disabled={page + 1 >= pages}
          onClick={() => onChange(page + 1)}
        />
      </div>
    </div>
  );
}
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
      {options.map((option) => (
        <button
          type="button"
          role="tab"
          aria-selected={value === option.id}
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
    const previous = root.activeElement as HTMLElement | null;
    const body = document.body;
    const scroll = body.style.overflow;
    body.style.overflow = "hidden";
    const focus = () =>
      node
        ?.querySelector<HTMLElement>(
          "input:enabled:not([type=hidden]),textarea:enabled,select:enabled,button:enabled",
        )
        ?.focus();
    focus();
    const handle = (event: KeyboardEvent) => {
      const dialogs = root.querySelectorAll('[role="dialog"]');
      if (dialogs[dialogs.length - 1] !== node) return;
      if (event.key === "Escape" && !busyRef.current) {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
      }
      if (event.key === "Tab") {
        const nodes = Array.from(
          node?.querySelectorAll<HTMLElement>(
            'button:enabled,input:enabled,textarea:enabled,select:enabled,a[href],[tabindex="0"]',
          ) || [],
        ).filter((el) => el.getAttribute("aria-hidden") !== "true");
        if (!nodes.length) {
          event.preventDefault();
          return;
        }
        if (
          event.shiftKey &&
          (root.activeElement === nodes[0] ||
            root.activeElement === node)
        ) {
          event.preventDefault();
          nodes[nodes.length - 1].focus();
        } else if (
          !event.shiftKey &&
          root.activeElement === nodes[nodes.length - 1]
        ) {
          event.preventDefault();
          nodes[0].focus();
        }
      }
    };
    root.addEventListener("keydown", handle as EventListener);
    return () => {
      root.removeEventListener("keydown", handle as EventListener);
      body.style.overflow = scroll;
      if (previous?.isConnected) previous.focus();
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
