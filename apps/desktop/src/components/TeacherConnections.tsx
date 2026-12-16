import { useState } from "react";
import { type Entity, type TeacherCollaborationResult, workbenchRawId, workstationId } from "@classmemo/shared";
import { localDate, request } from "../api";
import { useApp } from "../app-context";
import { useResource } from "../hooks";
import { Badge, Button, Dialog, Field, InlineError, Loading, Tabs } from "./ui";
import type { TeacherCollaborationModel } from "./teacher-collaboration-state";

async function readTeacherSettings() {
  async function setting(key: string) {
    const id = await workstationId("extension", "settings", key);
    const row = await request<Entity | null>("entity.get", { id });
    if (row?.kind === "workstation" && !row.deletedAt) return row.data.value;
  }
  const [hr, teacher, term, end] = await Promise.all(["hr", "teacher", "term", "termEnd"].map(setting));
  const name = teacher && typeof teacher === "object" && "name" in teacher ? teacher.name : "";
  return { hr, name: typeof name === "string" ? name : "", term: typeof term === "string" ? term : "", end: typeof end === "string" ? end : "" };
}

function IssueInvitation({ model }: { model: TeacherCollaborationModel }) {
  const { classes, toast } = useApp();
  const settings = useResource("collaboration:teacher-settings", readTeacherSettings);
  const [teacherName, setTeacherName] = useState("");
  const [subject, setSubject] = useState("");
  const [enteredTerm, setTerm] = useState("");
  const [enteredExpiry, setExpiresAt] = useState<string>();
  const [invitation, setInvitation] = useState("");
  const [offline, setOffline] = useState(false);
  const profile = settings.data;
  const cls = classes.find(c => !c.data.archived && workbenchRawId(c as unknown as Entity) === profile?.hr);
  const term = profile?.term || enteredTerm.trim();
  const expiresAt = enteredExpiry ?? (profile?.end && profile.end >= localDate() ? profile.end : "");
  if (!profile) return settings.error ? <InlineError error={settings.error} retry={settings.reload} /> : <Loading />;
  if (!cls || !profile.name) return <p>请先在设置中填写「个人信息」里的教师姓名，并在「班主任」里选择自己担任班主任的班级。</p>;
  if (invitation) return <div className="form-stack">
    <Field label="一次性邀请码" hint="请私下交给受邀老师，在 24 小时内完成绑定。一份邀请只可绑定一台电脑。">
      <textarea className="input" readOnly rows={3} value={invitation} onFocus={e => e.target.select()} />
    </Field>
    <p className="field-hint">{offline ? "请对方在「使用邀请」中绑定班级并导出绑定申请。你导入申请后，将生成的回执私下交给对方导入。" : "请对方在同一局域网打开「使用邀请」。无法连接时，也可以交换加密协作包。"}</p>
    <div className="collab-actions">
      <Button onClick={async () => { try { await navigator.clipboard.writeText(invitation); toast("邀请码已复制"); }
        catch { toast("请选择上方完整邀请码并手动复制。", "error"); } }}>复制邀请码</Button>
      <Button onClick={() => setInvitation("")}>完成</Button>
    </div>
  </div>;
  return <form className="form-stack" onSubmit={async e => {
    e.preventDefault();
    const result = await model.run({ op: "issue", ...(offline && { offline: true }), classId: cls.id, homeroomName: profile.name, teacherName: teacherName.trim(), subject: subject.trim(), term, expiresAt });
    if (result?.invitation) setInvitation(result.invitation);
  }}>
    <div className="collab-summary"><strong>{cls.data.name}</strong><span>班主任 {profile.name}</span></div>
    <div className="form-grid">
      <Field label="邀请哪位任课老师"><input type="text" required maxLength={128} value={teacherName} onChange={e => setTeacherName(e.target.value)} /></Field>
      <Field label="任教学科"><input type="text" required maxLength={128} value={subject} onChange={e => setSubject(e.target.value)} /></Field>
      <Field label="任教学期"><input type="text" required maxLength={160} readOnly={!!profile.term} value={profile.term || enteredTerm} onChange={e => setTerm(e.target.value)} /></Field>
      <Field label="授权截止日期"><input type="date" min={localDate()} max={profile.end || undefined} required value={expiresAt} onChange={e => setExpiresAt(e.target.value)} /></Field>
    </div>
    <label><input type="checkbox" checked={offline} onChange={e => setOffline(e.target.checked)} /> 仅通过文件协作</label>
    <p className="field-hint">{offline ? "无需连接同一网络。用加密文件交换绑定申请、观察与回执，每次都需手动传递和导入。" : "默认通过局域网连接，离线时可手动交换加密文件。"}</p>
    <div className="collab-actions"><Button type="submit" tone="primary" disabled={model.busy || !teacherName.trim() || !subject.trim() || !term || !expiresAt}>生成一次性邀请</Button></div>
  </form>;
}

function JoinInvitation({ model, preferredClassId, joined }: { model: TeacherCollaborationModel; preferredClassId?: string; joined: () => void }) {
  const app = useApp();
  const [code, setCode] = useState("");
  const [classId, setClassId] = useState(preferredClassId || app.selectedClassId || "");
  const [scope, setScope] = useState<TeacherCollaborationResult["invitationScope"]>();
  const localClass = app.classes.find(c => c.id === classId && !c.data.archived);
  return <form className="form-stack" onSubmit={async e => {
    e.preventDefault();
    if (!scope) {
      const result = await model.run({ op: "inspect", code: code.trim() });
      setScope(result?.invitationScope);
    } else if (await model.run({ op: "join", code: code.trim(), localClassId: classId })) joined();
  }}>
    <Field label="一次性邀请码" hint="请核对教师姓名、任教学科和学期。无法直接连接时，可在「我的连接」中导出绑定申请。">
      <textarea required maxLength={8000} rows={3} autoComplete="off" value={code} onChange={e => { setCode(e.target.value); setScope(undefined); }} />
    </Field>
    <Field label="对应的本地教学班" hint="分享时会核对双方班级中学生的姓名和唯一学号。">
      <select required value={classId} onChange={e => { setClassId(e.target.value); setScope(undefined); }}>
        <option value="">选择班级</option>
        {app.classes.filter(c => !c.data.archived).map(c => <option key={c.id} value={c.id}>{c.data.name}</option>)}
      </select>
    </Field>
    {scope && <div className="collab-receipt">
      <h3 className="collab-label">请核对邀请的任教关系</h3>
      <strong>{scope.teacherName} · {scope.subject}</strong>
      <p>班主任 {scope.homeroomName} · {scope.className}</p>
      <p>对应本地班级 {localClass?.data.name} · {scope.term} · 授权至 {scope.expiresAt}</p>
    </div>}
    <div className="collab-actions"><Button type="submit" tone="primary" disabled={model.busy || !localClass || !code.trim()}>{scope ? "确认绑定班级" : "核对邀请"}</Button></div>
  </form>;
}

const memberState = { invited: "等待接受", active: "已连接", revoked: "已解除", expired: "已过期" };

export function TeacherConnections({ model, onClose, preferredClassId }: { model: TeacherCollaborationModel; onClose: () => void; preferredClassId?: string }) {
  const app = useApp();
  const [tab, setTab] = useState<"list" | "join" | "issue">(preferredClassId ? "join" : "list");
  const state = model.state;
  return <Dialog title="教师协作连接" onClose={onClose} busy={model.busy} nested footer={<Button onClick={onClose}>关闭</Button>}>
    <div className="form-stack">
      <Tabs label="协作连接操作" options={[{ id: "list", label: "我的连接" }, { id: "join", label: "使用邀请" }, { id: "issue", label: "邀请任课老师" }]} value={tab} onChange={setTab} />
      <InlineError error={model.error} />
      {tab === "join" ? <JoinInvitation model={model} preferredClassId={preferredClassId} joined={() => setTab("list")} /> :
        tab === "issue" ? <IssueInvitation model={model} /> : !state ? <Loading /> : <>
          <div className="collab-actions">
            <Button disabled={model.busy} onClick={() => void model.run({ op: "importPackage" })}>导入协作包</Button>
            <span className="field-hint">支持加密的绑定申请、课堂观察和回执。</span>
          </div>
          {!state.members.length && !state.memberships.length && (
            <div className="form-stack">
              <p className="subtle">还没有协作连接。班主任可邀请任课老师，已收到邀请码的老师可选择「使用邀请」。</p>
              <div className="collab-actions">
                <Button tone="primary" onClick={() => setTab("issue")}>邀请任课老师</Button>
                <Button onClick={() => setTab("join")}>使用邀请</Button>
              </div>
            </div>
          )}
          {state.members.map(m => <div key={m.id} className="collab-connection">
            <div><strong>{m.teacherName} · {m.subject}</strong><p>{m.className} · {m.term} · 授权至 {m.expiresAt}</p></div>
            <Badge>{memberState[m.state]}</Badge>
            {m.offline && <Badge>文件协作</Badge>}
            {(m.state === "invited" || m.state === "active") && <Button small onClick={async () => {
              if (await app.confirm({ title: "解除任教授权？", message: m.teacherName + " 将无法继续向此班分享观察。", confirmLabel: "解除授权", danger: true }))
                await model.run({ op: "revoke", classId: m.classId, memberId: m.id });
            }}>解除授权</Button>}
          </div>)}
          {state.memberships.map(m => <div key={m.id} className="collab-connection">
            <div><strong>班主任 {m.homeroomName}</strong><p>{m.className} · {m.subject} · {m.term} · 授权至 {m.expiresAt}</p></div>
            <Badge>{m.status === "active" ? "已连接" : m.status === "joining" ? "等待连接" : "已暂停"}</Badge>
            {m.offline && <Badge>文件协作</Badge>}
            {m.status === "joining" && <>
              <Button small disabled={model.busy} onClick={() => void model.run({ op: "exportPackage", kind: "enroll", id: m.id })}>导出绑定申请</Button>
              <p>把申请交给班主任导入，再导入对方返回的回执，即可分享观察。</p>
            </>}
            {m.reason && <p className="field-hint">{m.reason}</p>}
            <Button small onClick={async () => {
              if (await app.confirm({ title: "断开教师协作连接？", message: "此设备将停止向该班主任投递课堂观察。", confirmLabel: "断开连接", danger: true }))
                await model.run({ op: "disconnect", membershipId: m.id });
            }}>断开连接</Button>
          </div>)}
        </>}
    </div>
  </Dialog>;
}
