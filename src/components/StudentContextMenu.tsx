// 「学生行」右键菜单——今日页重点关注行/班级页有动态与完整名单
// 行/学生页列表行三处共用同一套操作(加待办/标记或取消重点关注/改名/删除),
// 抽成一个自包含组件而不是在三个页面各写一遍:除了菜单本身,右键选中后弹出
// 的「改名」`InputModal`/「加待办」`AddTodoDialog`/「删除」二次确认
// `ConfirmDialog` 也一并由本组件持有和渲染,调用点只需要传入这一行对应的
// `student`(至少要有 `id`/`name`/`note`/`focused` 四个字段,三个页面各自的
// 数据形状——`Student`/`StudentActivity.student`/`filterStudents` 的返回值
// ——都满足)和操作成功后的 `onChanged`(即该页现成的 `load()`),不需要在
// 页面里额外管一份"当前正在编辑/删除哪个学生"的 state。
//
// 三个页面调用点的用法完全一致:
//   <StudentContextMenu student={s} onChanged={load}>
//     <div className="stu-row" onClick={...}>...</div>
//   </StudentContextMenu>
// `children` 必须是单个 React 元素(见 ContextMenu.tsx 顶部注释的 `asChild`
// 约束),原样转发给内部的 `<ContextMenu>`。
import { useState } from "react";
import { cmd } from "../lib/ipc";
import { toast } from "./Toast";
import ContextMenu from "./ContextMenu";
import ConfirmDialog from "./ConfirmDialog";
import AddTodoDialog from "./AddTodoDialog";
import InputModal from "./InputModal";
import ManualEventModal from "./ManualEventModal";

export type StudentContextMenuTarget = {
  id: number;
  name: string;
  note: string;
  focused: boolean;
};

export type StudentContextMenuProps = {
  student: StudentContextMenuTarget;
  /** 操作成功后调用,通常直接传该页现成的 `load`/`reload` 函数。 */
  onChanged: () => void;
  children: React.ReactElement;
};

type ModalState = "rename" | "addTodo" | "delete" | "manualEvent" | null;

export default function StudentContextMenu({ student, onChanged, children }: StudentContextMenuProps) {
  const [modal, setModal] = useState<ModalState>(null);

  const toggleFocus = async () => {
    await cmd.setStudentFocused(student.id, !student.focused).catch((e) => toast(`失败:${e}`, "error"));
    onChanged();
  };
  // 改名沿用 StudentProfile.tsx 的既有惯例:两字段同一命令,备注沿用现值。
  // 空名拒绝由 InputModal 默认行为兜底(allowBlank 不传 = false)。
  const submitRename = async (name: string) => {
    setModal(null);
    await cmd.updateStudent(student.id, name, student.note).catch((e) => toast(`失败:${e}`, "error"));
    onChanged();
  };
  const submitAddTodo = async (content: string, dueAt: string | null) => {
    setModal(null);
    await cmd.addTodo(student.id, content, dueAt).catch((e) => toast(`失败:${e}`, "error"));
    onChanged();
  };
  const confirmDelete = async () => {
    setModal(null);
    await cmd.deleteStudent(student.id).catch((e) => toast(`失败:${e}`, "error"));
    onChanged();
  };

  return (
    <>
      <ContextMenu
        items={[
          { label: "加待办", onSelect: () => setModal("addTodo") },
          { label: "手动记一条", onSelect: () => setModal("manualEvent") },
          { label: student.focused ? "取消重点关注" : "标记重点关注", onSelect: toggleFocus },
          { label: "改名", onSelect: () => setModal("rename") },
          { label: "删除", danger: true, onSelect: () => setModal("delete") },
        ]}
      >
        {children}
      </ContextMenu>
      {modal === "rename" && (
        <InputModal
          title="修改学生姓名"
          placeholder="学生姓名"
          initialValue={student.name}
          onSubmit={submitRename}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "addTodo" && (
        <AddTodoDialog studentName={student.name} onSubmit={submitAddTodo} onClose={() => setModal(null)} />
      )}
      {modal === "manualEvent" && (
        <ManualEventModal
          studentId={student.id}
          studentName={student.name}
          onDone={onChanged}
          onClose={() => setModal(null)}
        />
      )}
      <ConfirmDialog
        open={modal === "delete"}
        title={`删除 ${student.name}?`}
        message="将一并删除其名下所有事件与待办,不可恢复。"
        confirmLabel="删除"
        danger
        onConfirm={confirmDelete}
        onCancel={() => setModal(null)}
      />
    </>
  );
}
