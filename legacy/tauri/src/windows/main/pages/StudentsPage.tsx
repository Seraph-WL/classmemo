// 学生页 —— 跨班学生列表(全局模型,`class_id`
// 缺省即列全库)+ 姓名/拼音/别名即时筛选(纯函数 `filterStudents`,见
// `lib/pinyinFilter.ts`)+ 班级筛选 + 手动添加学生(既有 `cmd.createStudent`)。
import { useEffect, useMemo, useState } from "react";
import { cmd, type Class, type StudentWithAliases } from "../../../lib/ipc";
import { filterStudents } from "../../../lib/pinyinFilter";
import InputModal from "../../../components/InputModal";
import { toast } from "../../../components/Toast";
import StudentContextMenu from "../../../components/StudentContextMenu";

export default function StudentsPage({ onOpenStudent }: { onOpenStudent: (id: number) => void }) {
  const [all, setAll] = useState<StudentWithAliases[]>([]);
  const [classes, setClasses] = useState<Class[]>([]);
  const [classId, setClassId] = useState<number | null>(null); // null = 全部班级
  const [q, setQ] = useState("");
  const [showAdd, setShowAdd] = useState(false);

  const load = () => cmd.listStudentsWithAliases(classId).then(setAll).catch(() => setAll([]));
  useEffect(() => { cmd.listClasses().then(setClasses).catch(() => {}); }, []);
  useEffect(() => { load(); }, [classId]);

  const shown = useMemo(
    () => filterStudents(all.map((s) => ({ ...s.student, aliases: s.aliases })), q),
    [all, q],
  );

  const addStudent = () => {
    const cid = classId ?? classes[0]?.id;
    if (cid == null) { toast("请先创建班级", "error"); return; }
    setShowAdd(true);
  };
  const submitAddStudent = async (name: string) => {
    setShowAdd(false);
    const cid = classId ?? classes[0]?.id;
    if (cid == null) return;
    await cmd.createStudent({ class_id: cid, name, note: null }).catch((e) => toast(`添加失败:${e}`, "error"));
    load();
  };

  return (
    <div className="students-page">
      <div className="ph">
        <div><h2>学生</h2><p className="sub">全部班级 {all.length} 名学生 · 输入姓名、别名或拼音即时筛选</p></div>
        <button className="btn btn-quiet" onClick={addStudent}>＋ 添加学生</button>
      </div>
      <div className="filters">
        <button className={`f-chip${classId === null ? " on" : ""}`} onClick={() => setClassId(null)}>全部班级</button>
        {classes.map((c) => (
          <button key={c.id} className={`f-chip${classId === c.id ? " on" : ""}`} onClick={() => setClassId(c.id)}>{c.name}</button>
        ))}
      </div>
      <input className="stu-search" placeholder="搜索姓名 / 别名 / 拼音…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="stu-list">
        {shown.map((s) => (
          <StudentContextMenu key={s.id} student={s} onChanged={load}>
            <div className="stu-row" onClick={() => onOpenStudent(s.id)}>
              <div className="stu-av">{s.name.slice(0, 1)}</div>
              <div><b>{s.name}</b>{s.focused && <span className="chip plain">重点关注</span>}</div>
            </div>
          </StudentContextMenu>
        ))}
        {shown.length === 0 && <p className="sub" style={{ padding: "22px 4px" }}>没有匹配的学生——检查拼写,或点右上角"添加学生"。</p>}
      </div>
      {showAdd && (
        <InputModal
          title="学生姓名"
          placeholder="学生姓名"
          onSubmit={submitAddStudent}
          onClose={() => setShowAdd(false)}
        />
      )}
    </div>
  );
}
