// 可编辑待办行:今日页「今日待办」与学生档案「待办」原先各写了
// 一份近乎相同的行(勾选 + 内容 onBlur 提交 + 截止日 DatePicker),连同 todoDrafts
// 草稿态、空回退/不变则跳过的守卫都重复。抽成一个自持草稿的行组件,两页复用,
// 消除漂移。仅用于主窗口两页(不含面板 ConfirmCards 的待办编辑——那是不同形态、
// 挂 portalContainer)。
import { useEffect, useState } from "react";
import type { Todo } from "../lib/ipc";
import Checkbox from "./Checkbox";
import DatePicker from "./DatePicker";

export default function EditableTodoRow({
  todo,
  onToggle,
  onSave,
}: {
  todo: Todo;
  /** 勾选切换(调用方按当前 done 取反落库 + 刷新)。 */
  onToggle: () => void;
  /** 内容或截止日改动后提交(content 已 trim,dueAt 为 null 表示清空)。 */
  onSave: (content: string, dueAt: string | null) => void;
}) {
  // 内容草稿本地持有,onBlur 才提交(避免每敲一个字打一次 IPC)。外部 todo.content
  // 变化(刷新/他处改动)时同步草稿。
  const [draft, setDraft] = useState(todo.content);
  useEffect(() => setDraft(todo.content), [todo.content]);

  const commitContent = () => {
    const c = draft.trim();
    if (!c) {
      setDraft(todo.content); // 空回退,不落库
      return;
    }
    if (c === todo.content) return; // 未变则跳过
    onSave(c, todo.due_at);
  };

  return (
    <div className="todo-row">
      <Checkbox checked={todo.done} onChange={onToggle} />
      <input
        className="todo-in"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commitContent}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
      />
      <DatePicker
        value={todo.due_at}
        onChange={(v) => onSave(draft.trim() || todo.content, v)}
        placeholder="截止日"
        style={{ fontSize: 12, padding: "4px 8px" }}
        withTime
      />
    </div>
  );
}
