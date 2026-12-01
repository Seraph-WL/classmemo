import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePagination } from "@mantine/hooks";
import { ChevronLeft, ChevronRight } from "lucide-react";

export function clampPage(page: number, total: number, pageSize: number) {
  return Math.min(Math.max(0, page), Math.max(0, Math.ceil(total / pageSize) - 1));
}

export function Pagination({
  page, total, pageSize = 30, onChange, label = "列表分页", unit = "项", firstNumber = 1,
}: {
  page: number;
  total: number | undefined;
  pageSize?: number;
  onChange: (page: number) => void;
  label?: string;
  unit?: string;
  firstNumber?: number;
}) {
  const [lastTotal, setLastTotal] = useState(total);
  const [draft, setDraft] = useState<string | null>(null);
  const nav = useRef<HTMLElement>(null);
  const compactInput = useRef<HTMLInputElement>(null);
  const focusPage = useRef<number | undefined>(undefined);

  // Keep the controls and keyboard focus stable while a page is loading.
  const displayedTotal = total ?? lastTotal ?? 0;
  const pages = Math.ceil(displayedTotal / pageSize);
  const current = firstNumber + clampPage(page, displayedTotal, pageSize);
  const lastNumber = firstNumber + Math.max(0, pages - 1);
  // Mantine's total is an inclusive end value when a PDF section has an offset.
  const pager = usePagination({
    startValue: firstNumber, total: lastNumber, page: current,
    onChange: number => { if (number !== current) onChange(number - firstNumber); },
  });

  useEffect(() => {
    if (total === undefined) return;
    setLastTotal(total);
    const validPage = clampPage(page, total, pageSize);
    if (page !== validPage) onChange(validPage);
  }, [page, total, pageSize, onChange]);
  useEffect(() => setDraft(null), [page, firstNumber]);
  useLayoutEffect(() => {
    if (focusPage.current !== current) return;
    focusCurrent();
    focusPage.current = undefined;
  }, [current]);
  function focusCurrent() {
    const target = compactInput.current?.getClientRects().length
      ? compactInput.current
      : nav.current?.querySelector<HTMLButtonElement>('[aria-current="page"]');
    target?.focus({ preventScroll: true });
  }

  if (pages === 0) return null;
  const count = "共 " + displayedTotal + " " + unit;
  if (pages === 1) return <div className="pagination pagination-count">{unit === "页" ? `第 ${firstNumber} 页` : count}</div>;

  const target = Number(draft);
  const canJump = /^\d+$/.test(draft ?? "") && target >= firstNumber && target <= lastNumber;
  const rangeHint = `输入 ${firstNumber} 至 ${lastNumber} 的页码`;
  function submitJump() {
    if (!canJump) return;
    setDraft(null);
    if (target === current) { focusCurrent(); return; }
    focusPage.current = target;
    pager.setPage(target);
  }
  function onJumpKey(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && draft !== null) {
      event.stopPropagation();
      setDraft(null);
    } else if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      submitJump();
    }
  }
  const documentPages = unit === "页";
  const summary = documentPages && firstNumber !== 1 ? `原件第 ${firstNumber}–${lastNumber} 页` : count;
  return (
    <div className="pagination-shell">
      <nav ref={nav} className="pagination" aria-label={label} aria-busy={total === undefined || undefined}
        data-pages={pages} data-long={pages > 5 || undefined}>
        <span className="pagination-summary">{summary}</span>
        <div className="pagination-pages">
          <button className="pagination-prev" type="button" aria-label="上一页" title="上一页" disabled={current === firstNumber}
            onClick={() => { if (current === firstNumber + 1) focusPage.current = firstNumber; pager.previous(); }}>
            <ChevronLeft aria-hidden="true" />
          </button>
          {pager.range.map((number, index) => number === "dots"
            ? <span className="pagination-gap" key={"gap-" + index} aria-hidden="true">…</span>
            : <button className="pagination-number" type="button" key={number} aria-label={`第 ${number} 页`}
                aria-current={number === current ? "page" : undefined} onClick={() => pager.setPage(number)}>{number}</button>)}
          <span className="pagination-compact" onBlur={e => {
            if (!e.currentTarget.contains(e.relatedTarget)) setDraft(null);
          }}>
            <span className="pagination-compact-current">第
              <input ref={compactInput} type="text" inputMode="numeric" enterKeyHint="go" className="pagination-current-input"
                aria-label="当前页码" title={rangeHint} value={draft ?? String(current)} onFocus={e => e.target.select()}
                aria-invalid={draft !== null && !canJump || undefined} onChange={e => setDraft(e.target.value)} onKeyDown={onJumpKey} />
              页</span>
            {!documentPages && <span className="pagination-compact-total">共 {pages} 页</span>}
            {draft !== null && <button type="button" className="pagination-compact-go" disabled={!canJump} onClick={submitJump}>前往</button>}
          </span>
          <button className="pagination-next" type="button" aria-label="下一页" title="下一页" disabled={current === lastNumber}
            onClick={() => { if (current === lastNumber - 1) focusPage.current = lastNumber; pager.next(); }}>
            <ChevronRight aria-hidden="true" />
          </button>
        </div>
        {pages > 5 && <div className="pagination-jump">
          <input type="text" inputMode="numeric" enterKeyHint="go" aria-label="跳转页码" title={rangeHint} placeholder="页码"
            value={draft ?? ""} onChange={e => setDraft(e.target.value)} onKeyDown={onJumpKey} />
          <button type="button" disabled={!canJump} onClick={submitJump}>跳转</button>
        </div>}
        <span role="status" className="sr-only">{`第 ${current} 页`}</span>
      </nav>
    </div>
  );
}
