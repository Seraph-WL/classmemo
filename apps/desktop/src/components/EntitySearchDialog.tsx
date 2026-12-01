import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, FileText, Search, UserRound } from "lucide-react";
import type { Entity, ListResult, StudentData } from "@classmemo/shared";
import { displayDate, kindLabels, request } from "../api";
import { type Page, type Route, useApp } from "../app-context";
import { useDebounced, useResource } from "../hooks";
import { searchTerm, studentMatch } from "../student-search";
import { InlineError } from "./ui";

const pages: Record<string, Page> = {
  class: "students", student: "students", record: "records", event: "students", question: "questions",
  paper: "papers", lesson: "lessons", assessment: "assessments", score: "assessments", todo: "todos",
};
async function loadStudents() {
  const students: Entity<StudentData>[] = [];
  for (;;) {
    const page = await request<ListResult<StudentData>>("entity.list", { kind: "student", limit: 500, offset: students.length });
    students.push(...page.items);
    if (students.length >= page.total) return students;
    if (!page.items.length) throw Error("学生名单发生变化，请重新搜索。");
  }
}
interface Suggestion { key: string; title: string; detail: string; route: Route; student?: Entity<StudentData> }
const shortcuts: Suggestion[] = [
  { key: "directory", title: "学生名单", detail: "", route: { page: "students" } },
  { key: "timetable", title: "课表", detail: "", route: { page: "lessons", action: "timetable" } },
  { key: "todos", title: "待办与跟进", detail: "", route: { page: "todos" } },
];
function entitySuggestion(item: Entity): Suggestion {
  const { data, kind } = item;
  const title = String(data.name || data.title || data.stem || data.content || data.summary || data.text || kindLabels[kind]);
  return { key: item.id, title, detail: [kindLabels[kind], displayDate(item.updatedAt)].join(" · "),
    route: { page: kind === "event" && !data.studentId ? "records" : pages[kind],
      id: kind === "class" ? undefined : kind === "event" ? String(data.studentId || data.recordId || "") :
        kind === "score" ? String(data.assessmentId || "") : item.id,
      classId: kind === "class" ? item.id : typeof data.classId === "string" ? data.classId : undefined },
  };
}

export function EntitySearchDialog({ onClose, anchor, openStudent }: {
  onClose: () => void;
  anchor?: HTMLElement | null;
  openStudent?: (item: Entity<StudentData>) => boolean;
}) {
  const { navigate, classes, selectedClassId } = useApp();
  const [text, setText] = useState("");
  const [choice, setChoice] = useState("");
  const term = text.trim();
  const debounced = useDebounced(term, 140);
  const students = useResource("student-search-directory", loadStudents);
  const entities = useResource("suggestions:" + debounced, async () => {
    const response = debounced ? await request<ListResult>("entity.list", { kinds: Object.keys(pages), query: debounced, limit: 30 }) : { items: [] };
    return { term: debounced, items: response.items };
  });
  const listId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const close = useRef(onClose); close.current = onClose;
  const restore = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const el = panel.current!;
    restore.current = anchor ?? document.activeElement as HTMLElement | null;
    const position = () => {
      const box = anchor?.getBoundingClientRect();
      const left = box ? box.left : (window.innerWidth - el.offsetWidth) / 2;
      el.style.left = Math.max(8, Math.min(left, window.innerWidth - el.offsetWidth - 8)) + "px";
      el.style.top = Math.max(8, Math.min(box?.top ?? 82, window.innerHeight / 3)) + "px";
    };
    el.showPopover();
    position();
    input.current?.focus({ preventScroll: true });
    anchor?.setAttribute("aria-expanded", "true");
    const toggle = (event: Event) => { if ((event as ToggleEvent).newState === "closed") close.current(); };
    el.addEventListener("toggle", toggle);
    window.addEventListener("resize", position);
    return () => {
      el.removeEventListener("toggle", toggle);
      window.removeEventListener("resize", position);
      anchor?.setAttribute("aria-expanded", "false");
    };
  }, [anchor]);

  const classNames = useMemo(() => new Map(classes.map(c => [c.id, c.data.name])), [classes]);
  const ranked = useMemo(() => {
    if (!term) return [];
    const key = searchTerm(term);
    if (!key) return [];
    return (students.data || []).map(item => {
      const { name, number, aliases } = item.data;
      const score = Math.min(studentMatch(name, String(number ?? ""), key),
        ...(aliases || []).map(alias => studentMatch(alias, "", key) + 1));
      return { item, score };
    }).filter(match => Number.isFinite(match.score)).sort((a, b) => a.score - b.score ||
      Number(b.item.data.classIds.includes(selectedClassId)) - Number(a.item.data.classIds.includes(selectedClassId)) ||
      a.item.data.name.localeCompare(b.item.data.name, "zh-CN")).slice(0, 30);
  }, [students.data, term, selectedClassId]);
  const results = useMemo(() => {
    if (!term) return shortcuts;
    const items = new Map<string, Suggestion>();
    const student = (item: Entity<StudentData>) => { const { name, classIds, number } = item.data;
      items.set(item.id, { key: item.id, title: name, detail: [
        classIds.map(id => classNames.get(id)).filter(Boolean).join("、"), number && ("学号 " + number)
      ].filter(Boolean).join(" · ") || "学生", route: { page: "students", id: item.id }, student: item });
    };
    for (const match of ranked) student(match.item);
    // Ignore the previous request while the teacher is still typing.
    for (const item of entities.data?.term === term ? entities.data.items : []) {
      if (items.has(item.id)) continue;
      if (item.kind === "student") student(item as unknown as Entity<StudentData>);
      else items.set(item.id, entitySuggestion(item));
    }
    return [...items.values()];
  }, [ranked, term, entities.data, classNames]);
  const active = Math.max(0, results.findIndex(result => result.key === choice));
  useEffect(() => {
    panel.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active, term]);

  const accept = (result?: Suggestion) => {
    if (!result) return;
    onClose();
    if (result.student && openStudent?.(result.student)) return;
    void navigate(result.route);
  };
  const dismiss = () => {
    onClose();
    if (restore.current?.isConnected) restore.current.focus({ preventScroll: true });
  };
  const loading = term && (students.loading || debounced !== term || entities.loading || entities.data?.term !== term);
  return <div className="cm-omnibox" role="dialog" aria-label="搜索工作空间" popover="auto" ref={panel}>
    <div className="cm-omnibox-field"><Search size={18} aria-hidden="true" />
      <input ref={input} type="text" role="combobox" aria-label="搜索工作空间" aria-expanded="true" aria-autocomplete="list"
        aria-controls={listId} aria-activedescendant={results.length ? listId + "-" + active : undefined}
        placeholder="姓名、学号、拼音或关键词" autoComplete="off" spellCheck={false} maxLength={200} value={text}
        onChange={e => { setText(e.target.value); setChoice(""); }}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={event => {
          if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); dismiss(); }
          if (event.key === "Tab") { dismiss(); return; }
          if (event.key === "Enter") { event.preventDefault(); accept(results[active]); }
          if ((event.key === "ArrowDown" || event.key === "ArrowUp") && results.length) {
            event.preventDefault();
            setChoice(results[(active + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length].key);
          }
        }} /><button type="button" tabIndex={-1} aria-label="关闭搜索" onClick={dismiss}>Esc</button>
    </div>
    {!term && <p className="cm-omnibox-group">快速前往</p>}
    <div id={listId} role="listbox" aria-label="搜索建议" className="cm-omnibox-list">
      {results.map((result, i) => {
        const Icon = !term ? ArrowUpRight : result.student ? UserRound : FileText;
        return <button role="option" type="button" tabIndex={-1} key={result.key} id={listId + "-" + i}
          aria-selected={i === active} onMouseDown={e => e.preventDefault()} onClick={() => accept(result)}>
          <Icon size={16} aria-hidden="true" /><span><strong>{result.title}</strong>{result.detail && <small>{result.detail}</small>}</span>
        </button>;
      })}
    </div>
    {!results.length && !students.error && !entities.error && <p role="status" className="cm-omnibox-group">
      {loading ? "正在查找…" : "没有找到，试试姓名、拼音首字母或学号"}</p>}
    <InlineError error={students.error || (term === debounced ? entities.error : "")} />
  </div>;
}
