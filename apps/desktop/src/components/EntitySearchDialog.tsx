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
interface Suggestion { key: string; title: string; detail?: string; route: Route; student?: Entity<StudentData>; exactCommand?: boolean }
interface Shortcut extends Suggestion { aliases?: string[]; quick?: boolean }
const shortcuts: Shortcut[] = [
  { key: "go:directory", title: "学生名单", quick: true, route: { page: "students" } },
  { key: "go:timetable", title: "课表", aliases: ["课程表"], quick: true, route: { page: "lessons", action: "timetable" } },
  { key: "go:todos", title: "待办与跟进", quick: true, route: { page: "todos" } },
  { key: "go:note", title: "新建文字记录", aliases: ["写记录", "记一笔", "记录观察"], route: { page: "records", action: "new" } },
  { key: "go:todo", title: "添加待办", aliases: ["建待办", "新建待办"], route: { page: "todos", action: "new" } },
  { key: "go:recording", title: "开始录音", aliases: ["课堂录音"], route: { page: "records", action: "record" } },
  { key: "go:records", title: "课堂记录", route: { page: "records" } },
  { key: "go:resources", title: "科目资源", aliases: ["找教材", "找真题"], route: { page: "resources" } },
  { key: "go:recognize", title: "图片或文档识题", aliases: ["拍题", "识题"], route: { page: "questions", action: "import" } },
  { key: "go:reminders", title: "系统提醒", aliases: ["提醒设置", "通知", "上课提醒"], route: { page: "settings", action: "reminders" } },
  { key: "go:sync", title: "多设备同步", aliases: ["多端同步"], route: { page: "settings", action: "sync" } },
  { key: "go:update", title: "软件更新", aliases: ["检查更新"], route: { page: "settings", action: "update" } },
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
  const [submitted, setSubmitted] = useState("");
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
    if (!term) return shortcuts.filter(shortcut => shortcut.quick);
    const items = new Map<string, Suggestion>();
    const key = searchTerm(term);
    // Keep an exact action available while database results are loading. A broad
    // prefix or a single initial should still favor students and teaching material.
    const commands = key ? shortcuts.map(shortcut => {
      const score = Math.min(...[shortcut.title, ...(shortcut.aliases || [])].map(title => studentMatch(title, "", key)));
      return { shortcut, score };
    }).filter(match => Number.isFinite(match.score)).sort((a, b) => a.score - b.score) : [];
    const addCommand = (shortcut: Shortcut, exactCommand: boolean) => items.set(shortcut.key, { ...shortcut, detail: "工作台操作", exactCommand });
    for (const { shortcut, score } of commands) if (score === 0) addCommand(shortcut, true);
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
    for (const { shortcut } of commands.slice(0, 4)) if (!items.has(shortcut.key)) addCommand(shortcut, false);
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
    void navigate({ ...result.route });
  };
  const dismiss = () => {
    onClose();
    if (restore.current?.isConnected) restore.current.focus({ preventScroll: true });
  };
  const lookupError = term && (students.error || (term === debounced && entities.error));
  const loading = term && (students.loading || debounced !== term || entities.loading);
  useEffect(() => {
    if (!submitted || submitted !== term || loading) return;
    setSubmitted("");
    if (!lookupError) accept(results[0]);
  }, [submitted, term, loading, lookupError, results]);
  const retryLookup = () => {
    if (students.error) students.reload();
    if (entities.error) entities.reload();
    input.current?.focus();
  };
  return <div className="cm-omnibox" role="dialog" aria-label="搜索工作空间" popover="auto" ref={panel}>
    <div className="cm-omnibox-field"><Search size={18} aria-hidden="true" />
      <input ref={input} type="text" role="combobox" aria-label="搜索工作空间" aria-expanded="true" aria-autocomplete="list"
        aria-controls={listId} aria-activedescendant={results.length ? listId + "-" + active : undefined}
        placeholder="搜姓名、学号、拼音或工作台操作" autoComplete="off" spellCheck={false} maxLength={200} value={text}
        onChange={e => { setText(e.target.value); setChoice(""); setSubmitted(""); }}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={event => {
          if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); dismiss(); }
          if (event.key === "Tab" && (!lookupError || event.shiftKey)) { dismiss(); return; }
          if (event.key === "Enter") {
            event.preventDefault();
            if (loading && !choice && !results[active]?.exactCommand) setSubmitted(term);
            else accept(results[active]);
          }
          if ((event.key === "ArrowDown" || event.key === "ArrowUp") && results.length) {
            event.preventDefault();
            setSubmitted("");
            setChoice(results[(active + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length].key);
          }
        }} /><button type="button" tabIndex={-1} aria-label="关闭搜索" onClick={dismiss}>Esc</button>
    </div>
    {!term && <p className="cm-omnibox-group">快速前往</p>}
    <div id={listId} role="listbox" aria-label="搜索建议" className="cm-omnibox-list">
      {results.map((result, i) => {
        const Icon = result.key.startsWith("go:") ? ArrowUpRight : result.student ? UserRound : FileText;
        return <button role="option" type="button" tabIndex={-1} key={result.key} id={listId + "-" + i}
          aria-selected={i === active} onMouseDown={e => e.preventDefault()} onClick={() => accept(result)}>
          <Icon size={16} aria-hidden="true" /><span><strong>{result.title}</strong>{result.detail && <small>{result.detail}</small>}</span>
        </button>;
      })}
    </div>
    {(!results.length || submitted) && !lookupError && <p role="status" className="cm-omnibox-group">
      {loading ? "正在查找…" : "没有找到结果。可以换个关键词，或输入学生姓名的拼音首字母。"}</p>}
    {lookupError && <InlineError error={lookupError} retry={retryLookup} />}
  </div>;
}
