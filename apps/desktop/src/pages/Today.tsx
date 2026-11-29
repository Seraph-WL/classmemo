import {
  BookOpen,
  CalendarDays,
  Check,
  ChevronRight,
  ClipboardCheck,
  FilePenLine,
  FileText,
  GraduationCap,
  Mic,
  Plus,
  ScanText,
  Sparkles,
  Users,
} from "lucide-react";
import type { LessonData, RecordData, TodoData } from "@classmemo/shared";
import { displayDate, localDate, putEntity, request, weekDates } from "../api";
import { useApp } from "../app-context";
import { useEntities, useOperation } from "../hooks";
import {
  Badge,
  Button,
  CheckButton,
  EmptyState,
  InlineError,
  PageHeader,
  Panel,
  TextLink,
} from "../components/ui";

export function TodayPage() {
  const app = useApp();
  const date = new Date();
  const today = localDate(date);
  const classId = app.selectedClassId || undefined;
  const selectedClass = app.classes.find((item) => item.id === classId);
  const lessons = useEntities<LessonData>("lesson", {
    classId,
    filters: { date: today },
    limit: 5,
  });
  const todos = useEntities<TodoData>("todo", {
    classId,
    filters: { done: false },
    limit: 5,
  });
  const records = useEntities<RecordData>("record", { classId, limit: 4 });
  const op = useOperation();
  const counts = app.summary?.counts;
  const activeTasks = app.tasks.filter(
    (task) => task.status === "running" || task.status === "queued",
  );
  const hasClasses = (counts?.class || 0) > 0;
  const demo = async () => {
    if (
      !(await app.confirm({
        title: "添加示例工作空间？",
        message:
          "会添加一组示例班级、学生、记录与习题，帮助了解工作流程。之后可在设置中移除示例数据。",
        confirmLabel: "添加示例数据",
      }))
    )
      return;
    if (await op.run(() => request("workspace.demo"), "示例数据已准备好"))
      app.refresh();
  };
  return (
    <>
      <PageHeader
        eyebrow={date.toLocaleDateString("zh-CN", {
          year: "numeric",
          month: "long",
          day: "numeric",
          weekday: "long",
        })}
        title="今日工作台"
        description={
          selectedClass
            ? `${selectedClass.data.name} · 课堂中的每一次进步，都值得被看见。`
            : "从容开始今天的教学，把重要的细节留下来。"
        }
        actions={
          <Button
            icon={CalendarDays}
            onClick={() => void app.navigate({ page: "lessons" })}
          >
            查看课表
          </Button>
        }
      />
      <section className="hero">
        <div className="hero-copy">
          <div className="hero-label">陪伴教学的每一天</div>
          <h2>把注意力，留给课堂。</h2>
          <p>
            {hasClasses
              ? "随手记下课堂观察，让零散的瞬间成为清晰的成长记录。"
              : "建立班级、认识学生、留下一条课堂记录。你的教学工作空间，从这里开始。"}
          </p>
          <div className="button-group">
            <Button
              tone="primary"
              icon={hasClasses ? Mic : Plus}
              onClick={() =>
                void app.navigate({
                  page: hasClasses ? "records" : "students",
                  action: hasClasses ? "record" : undefined,
                })
              }
            >
              {hasClasses ? "开始课堂录音" : "建立我的班级"}
            </Button>
            <Button
              icon={FilePenLine}
              onClick={() =>
                void app.navigate({ page: "records", action: "new" })
              }
            >
              写一条记录
            </Button>
          </div>
        </div>
        <div className="hero-note">
          <strong>{String(date.getDate()).padStart(2, "0")}</strong>
          <div>
            {date.toLocaleDateString("zh-CN", { weekday: "long" })}
            <p>
              {date.getFullYear()} /{" "}
              {String(date.getMonth() + 1).padStart(2, "0")}
            </p>
          </div>
        </div>
      </section>
      <div className="stats">
        <div className="stat">
          <div>
            <p className="stat-label">教学班级</p>
            <p className="stat-number">
              {counts?.class ?? "—"}
              <span className="stat-unit">个班级</span>
            </p>
          </div>
          <div className="stat-icon">
            <GraduationCap />
          </div>
        </div>
        <div className="stat">
          <div>
            <p className="stat-label">陪伴的学生</p>
            <p className="stat-number">
              {counts?.student ?? "—"}
              <span className="stat-unit">位学生</span>
            </p>
          </div>
          <div className="stat-icon">
            <Users />
          </div>
        </div>
        <div className="stat">
          <div>
            <p className="stat-label">待跟进事项</p>
            <p className="stat-number">
              {app.summary?.openTodos ?? "—"}
              <span className="stat-unit">项待办</span>
            </p>
          </div>
          <div className="stat-icon">
            <ClipboardCheck />
          </div>
        </div>
        <div className="stat">
          <div>
            <p className="stat-label">待整理记录</p>
            <p className="stat-number">
              {app.summary?.pendingRecords ?? "—"}
              <span className="stat-unit">条记录</span>
            </p>
          </div>
          <div className="stat-icon">
            <FileText />
          </div>
        </div>
      </div>
      <InlineError
        error={op.error || app.classesError}
        retry={app.classesError ? app.refresh : undefined}
      />
      <div className="section-grid">
        <div className="stack">
          <Panel
            title="今日课程"
            action={
              <TextLink onClick={() => void app.navigate({ page: "lessons" })}>
                完整课表
              </TextLink>
            }
          >
            <div className="panel-body">
              <div className="week-strip">
                {weekDates().map((day) => (
                  <button
                    key={localDate(day)}
                    className={`day ${localDate(day) === today ? "today" : ""}`}
                    onClick={() =>
                      void app.navigate({
                        page: "lessons",
                        query: localDate(day),
                      })
                    }
                  >
                    <span>
                      {
                        [
                          "周日",
                          "周一",
                          "周二",
                          "周三",
                          "周四",
                          "周五",
                          "周六",
                        ][day.getDay()]
                      }
                    </span>
                    <strong>{day.getDate()}</strong>
                    <span className="day-dot" />
                  </button>
                ))}
              </div>
              <InlineError error={lessons.error} />
              {lessons.data?.items.length ? (
                lessons.data.items.map((lesson) => (
                  <div className="list-row" key={lesson.id}>
                    <div className="list-icon">
                      <BookOpen />
                    </div>
                    <div className="row-main">
                      <div className="row-title">{lesson.data.title}</div>
                      <div className="row-subtitle">
                        {lesson.data.startTime || "时间待定"}
                        {lesson.data.endTime
                          ? `–${lesson.data.endTime}`
                          : ""} ·{" "}
                        {app.classes.find(
                          (item) => item.id === lesson.data.classId,
                        )?.data.name ||
                          lesson.data.subject ||
                          "教学计划"}
                      </div>
                    </div>
                    <Badge
                      tone={
                        lesson.data.status === "completed" ? "green" : "blue"
                      }
                    >
                      {lesson.data.status === "completed" ? "已完成" : "待上课"}
                    </Badge>
                    <Button
                      small
                      tone="ghost"
                      onClick={() =>
                        void app.navigate({ page: "lessons", id: lesson.id })
                      }
                    >
                      查看
                    </Button>
                  </div>
                ))
              ) : (
                <EmptyState
                  compact
                  icon={CalendarDays}
                  title="今天的课表，等你安排"
                  description="把课程、教学目标和进度放在一起，备课时更有条理。"
                  action={
                    <Button
                      small
                      icon={Plus}
                      onClick={() =>
                        void app.navigate({ page: "lessons", action: "new" })
                      }
                    >
                      安排课程
                    </Button>
                  }
                />
              )}
            </div>
          </Panel>
          <Panel
            title="最近的课堂记录"
            action={
              <TextLink onClick={() => void app.navigate({ page: "records" })}>
                全部记录
              </TextLink>
            }
          >
            <div className="panel-body">
              <InlineError error={records.error} />
              {records.data?.items.length ? (
                records.data.items.map((record) => (
                  <div className="list-row" key={record.id}>
                    <div className="list-icon">
                      {record.data.source === "text" ? (
                        <FilePenLine />
                      ) : (
                        <Mic />
                      )}
                    </div>
                    <div className="row-main">
                      <button
                        className="record-title"
                        onClick={() =>
                          void app.navigate({ page: "records", id: record.id })
                        }
                      >
                        {record.data.title || "课堂记录"}
                      </button>
                      <div className="row-subtitle truncate">
                        {record.data.text.slice(0, 80) || "原始音频已保存"}
                      </div>
                    </div>
                    <div>
                      <Badge
                        tone={
                          record.data.status === "confirmed"
                            ? "green"
                            : "orange"
                        }
                      >
                        {record.data.status === "confirmed"
                          ? "已归档"
                          : "待整理"}
                      </Badge>
                      <div className="row-subtitle">
                        {displayDate(record.updatedAt)}
                      </div>
                    </div>
                  </div>
                ))
              ) : (
                <EmptyState
                  compact
                  icon={FilePenLine}
                  title="课堂的细节，值得留下"
                  description="一段文字或一段录音，都可以成为了解学生的起点。"
                  action={
                    <Button
                      small
                      onClick={() =>
                        void app.navigate({ page: "records", action: "new" })
                      }
                    >
                      记录一个课堂瞬间
                    </Button>
                  }
                />
              )}
            </div>
          </Panel>
        </div>
        <div className="stack">
          <Panel
            title="待跟进"
            action={
              <TextLink onClick={() => void app.navigate({ page: "todos" })}>
                全部待办
              </TextLink>
            }
          >
            <div className="panel-body">
              <InlineError error={todos.error} />
              {todos.data?.items.length ? (
                todos.data.items.map((todo) => (
                  <div className="list-row" key={todo.id}>
                    <CheckButton
                      label={`完成：${todo.data.content}`}
                      checked={false}
                      disabled={op.busy}
                      onClick={() => {
                        void op
                          .run(
                            () =>
                              putEntity(
                                "todo",
                                { ...todo.data, done: true },
                                todo,
                              ),
                            "已完成一项跟进",
                          )
                          .then(app.refresh);
                      }}
                    />
                    <div className="row-main">
                      <p className="row-title">{todo.data.content}</p>
                      <p className="row-subtitle">
                        {todo.data.dueAt
                          ? `计划 ${displayDate(todo.data.dueAt)}`
                          : "还没有设置日期"}
                      </p>
                    </div>
                  </div>
                ))
              ) : (
                <EmptyState
                  compact
                  icon={ClipboardCheck}
                  title="把牵挂，变成有回应的跟进"
                  description="记录需要关注的事，也可以从课堂观察中生成待办。"
                  action={
                    <Button
                      small
                      icon={Plus}
                      onClick={() =>
                        void app.navigate({ page: "todos", action: "new" })
                      }
                    >
                      添加待办
                    </Button>
                  }
                />
              )}
            </div>
          </Panel>
          <Panel title="常用工具">
            <div className="panel-body">
              <div className="quick-links">
                <button
                  className="quick-link"
                  onClick={() => void app.navigate({ page: "classroom" })}
                >
                  <Users />
                  <span>进入教室</span>
                </button>
                <button
                  className="quick-link"
                  onClick={() =>
                    void app.navigate({ page: "questions", action: "import" })
                  }
                >
                  <ScanText />
                  <span>导入习题</span>
                </button>
                <button
                  className="quick-link"
                  onClick={() => void app.navigate({ page: "papers" })}
                >
                  <FileText />
                  <span>编排试卷</span>
                </button>
              </div>
            </div>
          </Panel>
          {activeTasks.length > 0 && (
            <Panel padded>
              <div className="row">
                <span className="status-dot" />
                <span className="subtle">
                  {activeTasks.length} 项任务正在后台处理
                </span>
              </div>
              <p className="field-hint mt-sm">
                你可以继续记录与备课，处理结果会自动更新。
              </p>
            </Panel>
          )}
        </div>
      </div>
      {!hasClasses && (
        <div className="onboarding-strip">
          <Sparkles size={18} />
          <p>
            <strong>想先熟悉一下？</strong>{" "}
            添加示例班级与记录，体验从课堂观察到学生档案的过程。
          </p>
          <Button small tone="ghost" busy={op.busy} onClick={() => void demo()}>
            体验示例工作空间
            <ChevronRight />
          </Button>
        </div>
      )}
      <p className="footer-caption">ClassMemo · 本地优先，让教学记录自然发生</p>
    </>
  );
}
