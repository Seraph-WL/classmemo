// 班级页 —— 统计 + 标签筛选 + 有动态学生(默认视图)+ 完整
// 名单(可搜索)+ 批量导入(既有 cmd.importRoster)。数据来自后端聚合
// 命令 `class_dashboard`(见 src-tauri/src/dashboard.rs `build_class_dashboard`):
// `active` = 重点关注 ∪ 近 7 天有事件的学生(班级活跃度窗口,与今日页重点
// 关注的 14 天窗口无关),`roster` = 该班完整成员名单。

import { useEffect, useMemo, useState } from "react";
import { cmd, type Class, type ClassDashboard } from "../../../lib/ipc";
import InputModal from "../../../components/InputModal";
import Select from "../../../components/Select";
import { toast } from "../../../components/Toast";
import StudentContextMenu from "../../../components/StudentContextMenu";
import ClassContextMenu from "../../../components/ClassContextMenu";

export default function ClassPage({ onOpenStudent }: { onOpenStudent: (id: number) => void }) {
  const [classes, setClasses] = useState<Class[]>([]);
  const [classId, setClassId] = useState<number | null>(null);
  const [data, setData] = useState<ClassDashboard | null>(null);
  const [tag, setTag] = useState<string>("");
  const [q, setQ] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [showNewClass, setShowNewClass] = useState(false);
  // 真机反馈:「显示已归档班级」勾了没反应的根因是旧写法把
  // showArchived 塞进 useEffect 依赖去触发 cmd.listClasses(showArchived) 重新
  // 请求——一次异步 refetch 中间有时序窗口,肉眼看像"点了没反应"。改法是从
  // 根上去掉这条依赖:reloadClasses 永远整表拉全部班级(listClasses(true),
  // 含归档),「显示已归档」改成对这份已在内存里的 `classes` 做纯同步的
  // Array.filter(见下方 mngShown)——点分段切换按钮 → setShowArchived → 下
  // 一次渲染 useMemo 立刻算出新的显示集合,中间不经过任何 Promise,不可能
  // "没反应"。语义:关(默认)= 管理区只看未归档班,开 = 只看已归档班,两者
  // 互斥不叠加,避免归档多了和未归档混在一起显得乱。
  // 真机反馈:这个控件原本是孤零零一个 Checkbox,夹在「班级
  // 管理」网格和下面「标签筛选」的 chip 之间,显挤、像是标签栏的一部分。
  // 挪到「班级管理」sec-label 标题行右侧,并从 Checkbox 换成「未归档 |
  // 已归档」分段小切换(见下方 JSX 里的 `.seg-toggle`/`.seg-btn`,样式见
  // main.css)——纯视觉/位置改动,依旧只是设置这一个 showArchived 布尔值,
  // mngShown 的客户端过滤语义不变。
  const [showArchived, setShowArchived] = useState(false);
  // 改名/归档从「头部按钮作用于当前选中班(currentClass)」改成
  // 「班级管理网格每卡一个按钮,直接拿该卡自己的 cls.id/cls.archived」——
  // 根因修复:真机反馈里「取消归档不生效、勾选态混乱」都源于旧写法依赖
  // currentClass 这个可能与实际点击目标不同步的中间状态。管理网格每卡渲染
  // 时闭包捕获的就是 `classes` 数组里当次的那个 `cls` 对象,点击时直接把它
  // 的 id/archived 传给后端命令,不经过 classId/currentClass 这层间接引用,
  // 天然不会 stale。
  const [manageRenameCls, setManageRenameCls] = useState<Class | null>(null);

  // 永远整表拉全部班级(含归档)——「显示已归档」不再触发这个函数重新请求,
  // 它只负责把最新全量列表灌进 `classes` state;归档态的过滤全部下放到渲染
  // 时的纯同步 useMemo(见下方 unarchivedClasses/mngShown)。
  const reloadClasses = (keepId?: number | null) => {
    cmd.listClasses(true).then((cs) => {
      setClasses(cs);
      // 头部查看切换器只列未归档班——keepId/当前 id 若不在未归档集合里
      // (比如刚被这次操作归档掉了),兜底退回第一个未归档班。
      const unarchived = cs.filter((c) => !c.archived);
      setClassId((id) => {
        const wanted = keepId ?? id;
        return unarchived.some((c) => c.id === wanted) ? wanted : unarchived[0]?.id ?? null;
      });
    }).catch(() => {});
  };
  // 只在挂载时拉一次;showArchived 变化不再触发网络请求(见上方注释)。
  useEffect(() => { reloadClasses(); }, []);
  const load = (id: number) => cmd.classDashboard(id).then(setData).catch(() => setData(null));
  useEffect(() => { if (classId != null) load(classId); else setData(null); }, [classId]);

  const currentClass = classes.find((c) => c.id === classId) ?? null;
  // 头部查看切换器的候选集合:只列未归档班(已归档班只在下面「班级管理」
  // 网格勾选「显示已归档班级」后才能看到/取消归档)。
  const unarchivedClasses = useMemo(() => classes.filter((c) => !c.archived), [classes]);
  // 班级管理网格的显示集合:开关本身就是这份内存数据上的同步 filter——
  // 关 = 未归档班,开 = 已归档班,互斥不叠加(见上方 showArchived 声明处注释),
  // 点击即生效,不存在异步"没反应"的窗口。
  const mngShown = useMemo(
    () => classes.filter((c) => (showArchived ? c.archived : !c.archived)),
    [classes, showArchived],
  );
  // 班级管理网格的改名/归档:入参是该卡自己的 `cls`(mngShown map 时的当次
  // 元素),不是 currentClass/classId——即使用户正在头部切换器上看着别的班,
  // 或者刚归档的正好是当前查看的班,这里都精确只对被点击的那一卡生效。
  // reloadClasses 仍传 `classId`(头部「查看统计」选的是哪个班),尽量维持
  // 头部原地不跳;如果被操作的恰好是当前查看的班且刚被归档移出未归档集合,
  // reloadClasses 自带的兜底(见上方 unarchived.some 判断)会接管,切到第一
  // 个未归档班。
  const renameClassRow = async (cls: Class, name: string) => {
    setManageRenameCls(null);
    await cmd.updateClass(cls.id, name, cls.note).catch((e) => toast(`失败:${e}`, "error"));
    reloadClasses(classId);
  };
  const toggleArchiveRow = async (cls: Class) => {
    await cmd.archiveClass(cls.id, !cls.archived).catch((e) => toast(`失败:${e}`, "error"));
    reloadClasses(classId);
  };

  const activeShown = useMemo(() => {
    if (!data) return [];
    return tag ? data.active.filter((a) => a.tags.includes(tag)) : data.active;
  }, [data, tag]);
  const rosterShown = useMemo(() => {
    if (!data) return [];
    const kw = q.trim();
    return kw ? data.roster.filter((s) => s.name.includes(kw) || s.pinyin.includes(kw)) : data.roster;
  }, [data, q]);

  const newClass = () => setShowNewClass(true);
  const submitNewClass = async (name: string) => {
    setShowNewClass(false);
    const id = await cmd.createClass(name).catch(() => null);
    if (id != null) reloadClasses(id);
  };
  const classSelect = (
    <Select
      ariaLabel="切换班级"
      value={classId != null ? String(classId) : ""}
      onChange={(v) => setClassId(Number(v))}
      options={unarchivedClasses.map((c) => ({ value: String(c.id), label: c.name }))}
    />
  );
  // 头部只保留「切换查看哪个班的统计/名单」——改名/归档已挪到下面的「班级
  // 管理」网格(每卡作用于自己的 cls,见 renameClassRow/toggleArchiveRow),
  // 避免两套入口并存。右键快捷菜单保留作为等效入口(它已经是按传入的
  // `cls` 参数操作,不经过 currentClass 这层,不会引入新的 stale 问题)。
  // 右键菜单(ContextMenu Trigger asChild)必须包一层原生 `<span>` 再套 Select
  // ——Select 是自定义组件、不 forwardRef/透传 onContextMenu,直接当 asChild
  // 子元素会让 Radix 把右键事件/ref 静默丢弃(改名/归档右键失效)。span 是真实
  // DOM 节点,能接住这些。inline-flex 保持 Select 原有尺寸不塌。
  const classSwitcher = currentClass ? (
    <ClassContextMenu cls={currentClass} onChanged={() => reloadClasses(currentClass.id)}>
      <span style={{ display: "inline-flex" }}>{classSelect}</span>
    </ClassContextMenu>
  ) : (
    classSelect
  );

  if (classes.length === 0) {
    return (
      <div className="ph">
        <div>
          <h2>班级</h2>
          <p className="sub">还没有班级。</p>
          <button className="btn btn-primary" onClick={newClass}>+ 新建班级</button>
        </div>
        {showNewClass && (
          <InputModal
            title="新建班级名称"
            placeholder="新建班级名称"
            onSubmit={submitNewClass}
            onClose={() => setShowNewClass(false)}
          />
        )}
      </div>
    );
  }

  return (
    <div className="class-page">
      <div className="ph">
        {unarchivedClasses.length > 0 ? (
          <div>
            <h2>{classSwitcher}</h2>
            {data && <p className="sub">{data.student_count} 名学生 · 本周 {data.week_records} 条记录 · {data.open_todos} 条待办 · <b>{data.focused_count} 名重点关注</b></p>}
          </div>
        ) : (
          // 所有班级都已归档:头部没有可切换的未归档班,不渲染 classSwitcher/
          // 统计,提示去下面「班级管理」切到「已归档」取消归档。
          <div>
            <h2>班级</h2>
            <p className="sub">所有班级已归档。可在下方「班级管理」切到「已归档」查看并取消归档。</p>
          </div>
        )}
        <div className="row-actions">
          <button className="btn btn-quiet" onClick={newClass}>+ 新建班级</button>
        </div>
      </div>

      {/* 班级管理:双列网格,每卡改名/归档按钮直接作用于该卡
          自己的 cls(不依赖头部「当前选中班」),沿用同样的行绑定修复
          思路。「显示已归档班级」是对内存里 `classes` 的同步 filter(见上方
          mngShown)——关 = 未归档班,开 = 已归档班,不叠加;点击立即切换
          显示集合,修真机反馈里「勾选没反应」的根因。整块(标题+
          网格)包一层 `.class-mng-block` 只为加 margin-bottom,和下面的
          统计/有动态/名单/标签筛选拉开(真机反馈里贴太紧)。 */}
      <div className="class-mng-block">
        <div className="sec-label">
          班级管理
          <div className="seg-toggle" role="group" aria-label="显示未归档或已归档班级">
            <button
              type="button"
              className={`seg-btn${!showArchived ? " on" : ""}`}
              onClick={() => setShowArchived(false)}
            >
              未归档
            </button>
            <button
              type="button"
              className={`seg-btn${showArchived ? " on" : ""}`}
              onClick={() => setShowArchived(true)}
            >
              已归档
            </button>
          </div>
        </div>
        <div className="class-mng-grid">
          {mngShown.length === 0 && <p className="sub">(无)</p>}
          {mngShown.map((c) => (
            <div className={`class-mng-card${c.archived ? " archived" : ""}`} key={c.id}>
              <span className="class-mng-name">{c.name}</span>
              <span className="class-mng-ops">
                <button className="mini-btn" title="改名" onClick={() => setManageRenameCls(c)}>✏️ 改名</button>
                <button className="mini-btn" onClick={() => toggleArchiveRow(c)}>
                  {c.archived ? "取消归档" : "归档"}
                </button>
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* 真机反馈修复:全归档态下(unarchivedClasses.length===0
          → classId==null → data==null)以前这几段没按 classId 门控,会穿透
          渲染出「完整名单 · 0」这种误导性空态,且「批量导入名单」按钮点了
          setShowImport(true),但 modal 渲染条件里 `showImport && classId
          != null` 恒假——弹层出不来,按钮看起来点了没反应。改成整段按
          classId != null 门控;全归档时只显一句提示,不渲染任何会静默失效
          的按钮/入口。 */}
      {classId != null ? (
        <>
          {/* 标签筛选 */}
          {data && (
            <div className="filters">
              <button className={`f-chip${tag === "" ? " on" : ""}`} onClick={() => setTag("")}>全部</button>
              {data.available_tags.map((t) => (
                <button key={t} className={`f-chip${tag === t ? " on" : ""}`} onClick={() => setTag(t)}>{t}</button>
              ))}
            </div>
          )}

          {/* 有动态学生(默认视图) */}
          <div className="sec-label">有动态的学生</div>
          {activeShown.length === 0 && <p className="sub">暂无有动态的学生。</p>}
          {activeShown.map((a) => (
            <StudentContextMenu key={a.student.id} student={a.student} onChanged={() => classId != null && load(classId)}>
              <div className="stu-row" onClick={() => onOpenStudent(a.student.id)}>
                <div className="stu-av">{a.student.name.slice(0, 1)}</div>
                <div><b>{a.student.name}</b><div className="why">近 7 天 {a.recent_events} 条 · {a.tags.join(" / ") || "—"}</div></div>
                {a.student.focused && <span className="chip plain">重点关注</span>}
              </div>
            </StudentContextMenu>
          ))}

          {/* 完整名单(可搜索) */}
          <div className="sec-label">完整名单 · {data?.roster.length ?? 0}</div>
          <div className="roster-tools">
            <input placeholder="在完整名单中搜索学生…" value={q} onChange={(e) => setQ(e.target.value)} />
            <button className="cand-op ghost" onClick={() => setShowImport(true)}>批量导入名单</button>
          </div>
          <div className="roster-list">
            {rosterShown.map((s) => (
              <StudentContextMenu key={s.id} student={s} onChanged={() => classId != null && load(classId)}>
                <button className="roster-item" onClick={() => onOpenStudent(s.id)}>{s.name}</button>
              </StudentContextMenu>
            ))}
          </div>
        </>
      ) : (
        <p className="sub">所有班级已归档,取消归档后可查看名单、导入学生。</p>
      )}

      {showNewClass && (
        <InputModal
          title="新建班级名称"
          placeholder="新建班级名称"
          onSubmit={submitNewClass}
          onClose={() => setShowNewClass(false)}
        />
      )}
      {showImport && classId != null && (
        <ImportModal classId={classId} onClose={() => setShowImport(false)} onDone={() => { setShowImport(false); load(classId); }} />
      )}
      {manageRenameCls && (
        <InputModal
          title="修改班级名称"
          placeholder="班级名称"
          initialValue={manageRenameCls.name}
          onSubmit={(name) => renameClassRow(manageRenameCls, name)}
          onClose={() => setManageRenameCls(null)}
        />
      )}
    </div>
  );
}

function ImportModal(props: { classId: number; onClose: () => void; onDone: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const doImport = async () => {
    setBusy(true);
    try {
      const r = await cmd.importRoster(props.classId, text);
      toast(`导入完成:新增 ${r.added} 人,跳过 ${r.skipped} 人(已存在)`, "ok");
      props.onDone();
    } catch (e) { toast(`导入失败:${e}`, "error"); } finally { setBusy(false); }
  };
  return (
    <div className="modal-mask" onClick={props.onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>批量导入名单</h3>
        <p className="sub">从 Excel 复制一整列学生姓名,粘贴到下面(每行一个名字)。</p>
        <textarea className="text-input" rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder={"张浩\n王一诺\n李明"} />
        <div className="modal-foot">
          <button className="btn btn-primary" disabled={busy || !text.trim()} onClick={doImport}>导入</button>
          <button className="btn btn-text" onClick={props.onClose}>取消</button>
        </div>
      </div>
    </div>
  );
}
