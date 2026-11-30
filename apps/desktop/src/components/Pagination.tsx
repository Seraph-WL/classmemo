import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

export function clampPage(page: number, total: number, pageSize: number) {
  return Math.min(Math.max(0, page), Math.max(0, Math.ceil(total / pageSize) - 1));
}

// Keep the endpoints and a moving window. A one-page gap gets its own button.
function pageNumbers(current: number, count: number) {
  const start = Math.max(1, Math.min(current - 1, count - 4));
  const end = Math.min(count - 2, Math.max(3, current + 1));
  const numbers: (number | string)[] = [0];
  if (start > 1) numbers.push(start === 2 ? 1 : "before");
  for (let i = start; i <= end; i++) numbers.push(i);
  if (end < count - 2) numbers.push(end === count - 3 ? count - 2 : "after");
  numbers.push(count - 1);
  return numbers;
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
  const [jump, setJump] = useState("");
  useEffect(() => {
    if (total === undefined) return;
    setLastTotal(total);
    const validPage = clampPage(page, total, pageSize);
    if (page !== validPage) onChange(validPage);
  }, [page, total, pageSize, onChange]);
  useEffect(() => setJump(""), [page]);
  const nav = useRef<HTMLElement>(null);
  const focusPage = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (focusPage.current === page) {
      nav.current?.querySelector<HTMLButtonElement>('[aria-current="page"]')?.focus({ preventScroll: true });
      focusPage.current = undefined;
    }
  }, [page]);

  // Retain the controls during an asynchronous page fetch so keyboard focus survives.
  const displayedTotal = total ?? lastTotal;
  if (!displayedTotal) return null;
  const pages = Math.ceil(displayedTotal / pageSize);
  const current = clampPage(page, displayedTotal, pageSize);
  const lastNumber = firstNumber + pages - 1;
  const target = Number(jump);
  const canJump = /^\d+$/.test(jump) && target >= firstNumber && target <= lastNumber;
  function submitJump() {
    if (!canJump) return;
    focusPage.current = target - firstNumber;
    onChange(target - firstNumber);
    setJump("");
  }
  const count = "共 " + displayedTotal + " " + unit;
  if (pages === 1) return <div className="pagination pagination-count">{unit === "页" ? `第 ${firstNumber} 页` : count}</div>;
  return (
    <nav ref={nav} className="pagination" aria-label={label} aria-busy={total === undefined || undefined}>
      <span className="pagination-summary" aria-live="polite" aria-atomic="true">
        {unit === "页" ? "" : count + " · "}第 {current + firstNumber} 页{firstNumber === 1 ? " / " + pages : "（" + firstNumber + "–" + lastNumber + " 页）"}
      </span>
      <div className="pagination-pages">
        <button type="button" aria-label="上一页" title="上一页" disabled={current === 0} onClick={() => { if (current === 1) focusPage.current = 0; onChange(current - 1); }}>
          <ChevronLeft aria-hidden="true" />
        </button>
        {pageNumbers(current, pages).map((n) => typeof n === "string"
          ? <span key={n} className="pagination-gap" aria-hidden="true">…</span>
          : <button type="button" key={n} aria-label={`第 ${n + firstNumber} 页`}
              aria-current={n === current ? "page" : undefined}
              onClick={() => onChange(n)}>{n + firstNumber}</button>)}
        <button type="button" aria-label="下一页" title="下一页" disabled={current === pages - 1} onClick={() => { if (current === pages - 2) focusPage.current = pages - 1; onChange(current + 1); }}>
          <ChevronRight aria-hidden="true" />
        </button>
      </div>
      {pages > 5 && (
        <div className="pagination-jump">
          <input type="text" inputMode="numeric" aria-label="跳转页码" title={`输入 ${firstNumber} 至 ${lastNumber} 的页码`} placeholder="页码" value={jump}
            onChange={e => setJump(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); submitJump(); } }} />
          <button type="button" disabled={!canJump} onClick={submitJump}>跳转</button>
        </div>
      )}
    </nav>
  );
}
