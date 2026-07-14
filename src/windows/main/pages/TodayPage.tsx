import { useEffect, useState } from "react";
import { cmd, type TodayOverview } from "../../../lib/ipc";
import { toast } from "../../../components/Toast";
import StudentContextMenu from "../../../components/StudentContextMenu";
import EditableTodoRow from "../../../components/EditableTodoRow";

export default function TodayPage({ onOpenStudent }: { onOpenStudent: (id: number) => void }) {
  const [data, setData] = useState<TodayOverview | null>(null);
  const load = () => cmd.todayOverview().then(setData).catch(() => setData(null));
  useEffect(() => { load(); }, []);
  if (!data) return <div className="ph"><div><h2>今日</h2><p className="sub">加载中…</p></div></div>;

  // 拆词——「重点关注」只指手动标记(持久、带📌),自动死规则命中
  // (过期待办/近期负面)是「待跟进」的临时信号。今日列表两类都进(每行标原因),
  // 但顶部数字与语义分开,消除"有过期待办≠我标记了重点关注"的别扭。
  const manualCount = data.focused.filter((f) => f.manual).length;
  const followupCount = data.focused.filter((f) => !f.manual).length;

  const unfocus = async (id: number) => { await cmd.setStudentFocused(id, false).catch(() => {}); load(); };
  const toggleTodo = async (id: number, done: boolean) => { await cmd.setTodoDone(id, !done).catch(() => {}); load(); };
  // 已保存待办可编辑:内容/截止日改动落库(EditableTodoRow 管草稿与守卫)。
  const saveTodo = async (id: number, content: string, dueAt: string | null) => {
    await cmd.updateTodo(id, content, dueAt).catch((e) => toast(`失败:${e}`, "error"));
    load();
  };

  return (
    <div className="today">
      <div className="ph"><div><h2>今日</h2><p className="sub">今天的记录、待办与需要关注的学生</p></div></div>
      <div className="stats">
        <div className="stat teal"><div className="num">{data.today_records}</div><div className="lb">今日新增记录</div></div>
        <div className="stat"><div className="num">{data.inbox_count}</div><div className="lb">待整理</div></div>
        <div className="stat amber"><div className="num">{data.todo_count}</div><div className="lb">待办</div></div>
        <div className="stat warn"><div className="num">{manualCount}<span className="num-sep"> · </span>{followupCount}</div><div className="lb">重点关注 · 待跟进</div></div>
      </div>

      <div className="sec-label">今日需关注</div>
      {data.focused.length === 0 && <p className="sub">今天没有需要关注的学生。</p>}
      {data.focused.map((f) => (
        <StudentContextMenu key={f.student.id} student={f.student} onChanged={load}>
          <div className="stu-row" onClick={() => onOpenStudent(f.student.id)}>
            <div className="stu-av">{f.student.name.slice(0, 1)}</div>
            <div>
              <b>{f.student.name}</b>
              <div className="why">{f.reason}</div>
            </div>
            {f.manual && (
              <button className="pin" title="取消标记" onClick={(e) => { e.stopPropagation(); unfocus(f.student.id); }}>📌</button>
            )}
          </div>
        </StudentContextMenu>
      ))}

      <div className="sec-label">正向表现</div>
      {data.positive_today.length === 0 && <p className="sub">今天还没有记录到正向表现。</p>}
      {data.positive_today.map((e) => (
        <div
          key={e.id}
          className={`tl-ev pos${e.student_id != null ? " clickable" : ""}`}
          onClick={e.student_id != null ? () => onOpenStudent(e.student_id!) : undefined}
        >
          {e.student_name ? `${e.student_name} · ${e.summary}` : e.summary}
        </div>
      ))}

      <div className="sec-label">今日待办 · {data.todos_today.length}</div>
      {data.todos_today.map((t) => (
        <EditableTodoRow
          key={t.id}
          todo={t}
          onToggle={() => toggleTodo(t.id, t.done)}
          onSave={(content, dueAt) => saveTodo(t.id, content, dueAt)}
        />
      ))}
    </div>
  );
}
