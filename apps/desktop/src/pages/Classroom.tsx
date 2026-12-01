import { useEffect, useRef, useState } from "react";
import {
  Check,
  Clock3,
  FilePenLine,
  GraduationCap,
  Grip,
  LayoutGrid,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Save,
  Shuffle,
  Users,
} from "lucide-react";
import type { AttendanceData, Entity, StudentData } from "@classmemo/shared";
import { localDate, putEntity, request } from "../api";
import { useApp } from "../app-context";
import { useDirty, useEntities, useOperation, useResource } from "../hooks";
import { SpeakButton } from "../components/controls";
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  Field,
  InlineError,
  Loading,
  PageHeader,
  Pagination,
  Panel,
} from "../components/ui";

type AttendanceState = AttendanceData["students"][string];
const attendanceLabels: Record<AttendanceState, string> = {
  present: "到课",
  absent: "缺勤",
  late: "迟到",
  leave: "请假",
};
const attendanceOrder: AttendanceState[] = [
  "present",
  "absent",
  "late",
  "leave",
];

export function ClassroomPage() {
  const app = useApp();
  const classEntity = app.classes.find(
    (item) => item.id === app.selectedClassId,
  );
  const [page, setPage] = useState(0);
  const [date, setDate] = useState(localDate());
  const [changes, setChanges] = useState<Record<string, AttendanceState>>({});
  const [attendanceMark, setAttendanceMark] = useState<AttendanceState>("late");
  const [editingSeats, setEditingSeats] = useState(false);
  const [seatStudent, setSeatStudent] = useState<Entity<StudentData> | null>(
    null,
  );
  const [picked, setPicked] = useState<Entity<StudentData> | null>(null);
  const op = useOperation();
  const students = useEntities<StudentData>("student", {
    classId: app.selectedClassId || undefined,
    limit: 60,
    offset: page * 60,
  });
  const attendance = useEntities<AttendanceData>("attendance", {
    classId: app.selectedClassId || undefined,
    filters: { date },
    limit: 1,
  });
  useDirty(Object.keys(changes).length > 0);
  const attendanceEntity = attendance.data?.items[0];
  const states = { ...(attendanceEntity?.data.students || {}), ...changes };
  const columns = classEntity?.data.seatColumns || 6;
  useEffect(() => {
    setChanges({});
    setPage(0);
    setPicked(null);
  }, [app.selectedClassId, date]);
  const visibleStudents = [...(students.data?.items || [])].sort(
    (a, b) =>
      (a.data.seat ?? Number.MAX_SAFE_INTEGER) -
        (b.data.seat ?? Number.MAX_SAFE_INTEGER) ||
      (a.data.number || "").localeCompare(b.data.number || "", "zh-CN", {
        numeric: true,
      }),
  );
  const changeStatus = (studentId: string) => {
    if (states[studentId] === attendanceMark) return;
    setChanges((all) => {
      const next = { ...all, [studentId]: attendanceMark };
      if (attendanceMark === attendanceEntity?.data.students[studentId]) delete next[studentId];
      return next;
    });
  };
  const saveAttendance = async () => {
    const result = await op.run(async () => {
      if (!classEntity) throw new Error("请先选择班级。");
      return putEntity(
        "attendance",
        { classId: classEntity.id, date, students: states },
        attendanceEntity,
      );
    }, "课堂考勤已保存");
    if (result) {
      setChanges({});
      app.refresh();
    }
  };
  const changeColumns = async (value: number) => {
    if (!classEntity) return;
    if (
      await op.run(() =>
        putEntity(
          "class",
          { ...classEntity.data, seatColumns: value },
          classEntity,
        ),
      )
    )
      app.refresh();
  };
  if (!classEntity)
    return (
      <>
        <PageHeader
          title="我的教室"
          description="点名、计时、随手记录，为每一堂课准备好。"
        />
        <Panel>
          <EmptyState
            icon={GraduationCap}
            title="先选择一个班级"
            description="从右上角选择班级，或先创建班级并录入名单，就可以使用座位、考勤和随机点名。"
            action={
              <Button
                tone="primary"
                icon={Plus}
                onClick={() => void app.navigate({ page: "students" })}
              >
                管理班级与学生
              </Button>
            }
          />
        </Panel>
      </>
    );
  return (
    <>
      <PageHeader
        title={classEntity.data.name}
        description={`${classEntity.data.subject || "课堂工作空间"} · 选择考勤状态后，可连续点击学生座位登记。`}
        actions={
          <>
            <Button
              icon={FilePenLine}
              onClick={() =>
                void app.navigate({ page: "records", action: "new" })
              }
            >
              课堂观察
            </Button>
            <Button
              icon={Users}
              onClick={() => void app.navigate({ page: "students" })}
            >
              学生名单
            </Button>
          </>
        }
      />
      <div className="section-grid classroom-layout">
        <div className="stack">
          <Panel>
            <div className="classroom-tools">
              <div>
                <h2 style={{ fontSize: 14 }}>
                  课堂座位{" "}
                  <span className="subtle tiny">
                    · {students.data?.total || 0} 位学生
                  </span>
                </h2>
                <p className="field-hint">
                  {editingSeats
                    ? "点击学生，为其设置座位编号。"
                    : "选择下方状态，再点学生座位。"}
                </p>
              </div>
              <div className="button-group">
                <select
                  aria-label="座位列数"
                  value={columns}
                  style={{ width: 77, minHeight: 30, fontSize: 11 }}
                  onChange={(e) => void changeColumns(Number(e.target.value))}
                >
                  {[3, 4, 5, 6, 7, 8].map((value) => (
                    <option key={value} value={value}>
                      {value} 列
                    </option>
                  ))}
                </select>
                <Button
                  small
                  icon={LayoutGrid}
                  tone={editingSeats ? "soft" : "default"}
                  onClick={() => setEditingSeats(!editingSeats)}
                >
                  {editingSeats ? "完成调整" : "调整座位"}
                </Button>
              </div>
            </div>
            {!editingSeats && (
              <div className="button-group" role="group" aria-label="点座位登记的状态">
                {attendanceOrder.map(status => (
                  <Button key={status} small tone={status === attendanceMark ? "primary" : "default"}
                    aria-pressed={status === attendanceMark} onClick={() => setAttendanceMark(status)}>
                    {attendanceLabels[status]}
                  </Button>
                ))}
              </div>
            )}
            <InlineError
              error={students.error || attendance.error || op.error}
            />
            {students.loading && !students.data ? (
              <Loading />
            ) : !visibleStudents.length ? (
              <EmptyState
                icon={Users}
                title="教室里还没有学生"
                description="先添加名单，接下来就可以安排座位和点名了。"
                action={
                  <Button
                    icon={Plus}
                    onClick={() => void app.navigate({ page: "students" })}
                  >
                    添加学生
                  </Button>
                }
              />
            ) : (
              <div className="seating-room">
                <div className="blackboard">讲 台</div>
                <div
                  className="seating-grid"
                  style={{
                    gridTemplateColumns: `repeat(${columns}, minmax(0,1fr))`,
                  }}
                >
                  {visibleStudents.map((student, index) => (
                    <button
                      className={`seat ${states[student.id] || ""} ${picked?.id === student.id ? "picked" : ""}`}
                      key={student.id}
                      aria-label={`${student.data.name}，${states[student.id] ? attendanceLabels[states[student.id]] : "未点名"}`}
                      onClick={() =>
                        editingSeats
                          ? setSeatStudent(student)
                          : changeStatus(student.id)
                      }
                    >
                      <span className="seat-number">
                        {student.data.seat || index + page * 60 + 1}
                      </span>
                      <span className="seat-name">{student.data.name}</span>
                      <span className="seat-status">
                        {editingSeats
                          ? `学号 ${student.data.number || "—"}`
                          : states[student.id]
                            ? attendanceLabels[states[student.id]]
                            : "未点名"}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <Pagination
              page={page}
              unit="人"
              total={students.data?.total}
              pageSize={60}
              onChange={setPage}
            />
          </Panel>
          <Panel padded>
            <div className="row between wrap">
              <div className="row">
                <Field label="考勤日期">
                  <input
                    type="date"
                    required
                    value={date}
                    onChange={async (e) => {
                      const next = e.target.value;
                      if (!next) return;
                      if (
                        Object.keys(changes).length &&
                        !(await app.confirm({
                          title: "切换考勤日期？",
                          message: "当前考勤尚未保存，切换日期会放弃这些变更。",
                          confirmLabel: "切换日期",
                          danger: true,
                        }))
                      )
                        return;
                      setDate(next);
                    }}
                  />
                </Field>
                <span className="subtle tiny" style={{ paddingTop: 19 }}>
                  {Object.keys(changes).length
                    ? "有未保存的考勤"
                    : attendanceEntity
                      ? "本次考勤已保存"
                      : "尚未保存考勤"}
                </span>
              </div>
              <div className="button-group">
                <Button
                  small
                  icon={Check}
                  onClick={() =>
                    setChanges((all) => ({
                      ...all,
                      ...Object.fromEntries(
                        visibleStudents.map((student) => [
                          student.id,
                          "present" as const,
                        ]),
                      ),
                    }))
                  }
                >
                  本页到齐
                </Button>
                <Button
                  small
                  tone="primary"
                  icon={Save}
                  busy={op.busy}
                  onClick={() => void saveAttendance()}
                >
                  保存考勤
                </Button>
              </div>
            </div>
          </Panel>
        </div>
        <div className="stack">
          <RandomPicker total={students.data?.total || 0} onPick={setPicked} />
          <Timer />
        </div>
      </div>
      {seatStudent && (
        <SeatEditor
          student={seatStudent}
          currentStudents={visibleStudents}
          onClose={() => setSeatStudent(null)}
        />
      )}
    </>
  );
}

function SeatEditor({
  student,
  currentStudents,
  onClose,
}: {
  student: Entity<StudentData>;
  currentStudents: Entity<StudentData>[];
  onClose: () => void;
}) {
  const app = useApp();
  const [seat, setSeat] = useState(student.data.seat || 1);
  const op = useOperation();
  const save = async () => {
    const result = await op.run(async () => {
      if (!Number.isInteger(seat) || seat < 1 || seat > 500)
        throw new Error("座位编号应在 1–500 之间。");
      const occupied = currentStudents.find(
        (item) => item.id !== student.id && item.data.seat === seat,
      );
      if (occupied)
        return request("entity.batch", {
          operations: [
            {
              method: "entity.put",
              params: {
                kind: "student",
                id: student.id,
                expectedRevision: student.revision,
                data: { ...student.data, seat },
              },
            },
            {
              method: "entity.put",
              params: {
                kind: "student",
                id: occupied.id,
                expectedRevision: occupied.revision,
                data: { ...occupied.data, seat: student.data.seat },
              },
            },
          ],
        });
      return putEntity("student", { ...student.data, seat }, student);
    }, "座位已保存");
    if (result) {
      app.refresh();
      onClose();
    }
  };
  return (
    <Dialog
      title={`调整 ${student.data.name} 的座位`}
      narrow
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>取消</Button>
          <Button tone="primary" busy={op.busy} onClick={() => void save()}>
            保存座位
          </Button>
        </>
      }
    >
      <Field
        label="座位编号"
        hint="按编号从前到后排列。本页已有相同编号时，会交换两位学生的座位。"
      >
        <input
          type="number"
          min="1"
          max="500"
          value={seat}
          onChange={(e) => setSeat(Number(e.target.value))}
        />
      </Field>
      <InlineError error={op.error} />
    </Dialog>
  );
}

function RandomPicker({
  total,
  onPick,
}: {
  total: number;
  onPick: (student: Entity<StudentData>) => void;
}) {
  const app = useApp();
  const [picked, setPicked] = useState<Entity<StudentData> | null>(null);
  const [used, setUsed] = useState<number[]>([]);
  const op = useOperation();
  useEffect(() => {
    setPicked(null);
    setUsed([]);
  }, [app.selectedClassId, total]);
  const pick = async () => {
    const result = await op.run(async () => {
      if (!total) throw new Error("班级中还没有学生，请先录入名单。");
      const pool = Array.from({ length: total }, (_, index) => index).filter(
        (index) => !used.includes(index),
      );
      const candidates = pool.length
        ? pool
        : Array.from({ length: total }, (_, index) => index);
      const random = new Uint32Array(1);
      crypto.getRandomValues(random);
      const offset =
        candidates[
          Math.floor((random[0] / (0xffffffff + 1)) * candidates.length)
        ];
      const response = await request<{ items: Entity<StudentData>[] }>(
        "entity.list",
        { kind: "student", classId: app.selectedClassId, limit: 1, offset },
      );
      if (!response.items[0]) throw new Error("名单发生了变化，请重试。");
      setUsed(pool.length ? [...used, offset] : [offset]);
      return response.items[0];
    });
    if (result) {
      setPicked(result);
      onPick(result);
    }
  };
  return (
    <Panel>
      <div className="panel-header">
        <h2>随机点名</h2>
        <Shuffle size={16} color="var(--muted)" />
      </div>
      <div className="panel-body" style={{ textAlign: "center" }}>
        <p className="field-hint">每一轮尽量让每位同学都有机会</p>
        <div className="random-name" aria-live="polite">
          {picked?.data.name || "准备好了"}
        </div>
        <p className="subtle tiny" style={{ marginBottom: 20 }}>
          {picked
            ? `学号 ${picked.data.number || "未设置"} · 本轮已点 ${used.length} / ${total} 人`
            : `从 ${total} 位学生中随机选择`}
        </p>
        <Button
          tone="primary"
          icon={Shuffle}
          busy={op.busy}
          onClick={() => void pick()}
        >
          {picked ? "下一位同学" : "开始点名"}
        </Button>
        {picked && (
          <div
            className="button-group mt-sm"
            style={{ justifyContent: "center" }}
          >
            <SpeakButton text={picked.data.name} />
            <Button
              small
              tone="ghost"
              onClick={() =>
                void app.navigate({ page: "students", id: picked.id })
              }
            >
              学生档案
            </Button>
          </div>
        )}
        <InlineError error={op.error} />
      </div>
    </Panel>
  );
}

function Timer() {
  const app = useApp();
  const [duration, setDuration] = useState(300);
  const [remaining, setRemaining] = useState(300);
  const [running, setRunning] = useState(false);
  const deadline = useRef(0);
  const finish = useRef(false);
  useEffect(() => {
    if (!running) return;
    const interval = setInterval(() => {
      const next = Math.max(
        0,
        Math.ceil((deadline.current - Date.now()) / 1000),
      );
      setRemaining(next);
      if (!next) {
        setRunning(false);
        if (!finish.current) {
          finish.current = true;
          app.toast("课堂计时结束");
        }
      }
    }, 200);
    return () => clearInterval(interval);
  }, [running, app.toast]);
  const toggle = () => {
    if (running) setRunning(false);
    else {
      const seconds = remaining || duration;
      setRemaining(seconds);
      deadline.current = Date.now() + seconds * 1000;
      finish.current = false;
      setRunning(true);
    }
  };
  const preset = (minutes: number) => {
    setRunning(false);
    setDuration(minutes * 60);
    setRemaining(minutes * 60);
    finish.current = false;
  };
  return (
    <Panel>
      <div className="panel-header">
        <h2>课堂计时</h2>
        <Clock3 size={16} color="var(--muted)" />
      </div>
      <div className="timer-card" style={{ paddingTop: 0 }}>
        <div
          className="timer-display"
          aria-label={`剩余 ${Math.floor(remaining / 60)} 分 ${remaining % 60} 秒`}
        >
          {String(Math.floor(remaining / 60)).padStart(2, "0")}:
          {String(remaining % 60).padStart(2, "0")}
        </div>
        <div className="button-group" style={{ justifyContent: "center" }}>
          <Button icon={running ? Pause : Play} tone="soft" onClick={toggle}>
            {running
              ? "暂停"
              : remaining === duration
                ? "开始"
                : remaining
                  ? "继续"
                  : "再来一次"}
          </Button>
          <Button
            icon={RefreshCw}
            onClick={() => {
              setRunning(false);
              setRemaining(duration);
            }}
          >
            重置
          </Button>
        </div>
        <div className="timer-presets">
          {[1, 3, 5, 10].map((minutes) => (
            <button key={minutes} onClick={() => preset(minutes)}>
              {minutes} 分钟
            </button>
          ))}
        </div>
        <Field label="自定义时长（分钟）">
          <input
            type="number"
            min="1"
            max="180"
            value={Math.floor(duration / 60)}
            onChange={(e) => {
              const value = Number(e.target.value);
              if (value >= 1 && value <= 180) preset(value);
            }}
            style={{ marginTop: 5 }}
          />
        </Field>
      </div>
    </Panel>
  );
}
