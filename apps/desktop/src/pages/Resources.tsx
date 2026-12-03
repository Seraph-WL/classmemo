import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Presentation, Save } from "lucide-react";
import { request } from "../api";
import { useApp } from "../app-context";
import { TagInput } from "../components/controls";
import {
  Button,
  Field,
  InlineError,
  Loading,
  PageHeader,
  Panel,
  Tabs,
} from "../components/ui";
import { useDirty, useOperation, useResource } from "../hooks";
import { TextbookShelf } from "../resources/TextbookShelf";
import { ResourceCatalog } from "../resources/Catalog";
import { Library, DocumentFiles, type LocalReader } from "../resources/Library";
import { RangeLinks } from "../resources/RangeLinks";
import {
  browseFilters,
  grades,
  listResources,
  loadResourceProfile,
  rangeLabel,
  saveResourcePreference,
  type ResourceProfile,
  stages,
  subjects,
  type ResourceSelection,
  type Stage,
} from "../resources/model";
import sheet from "../resources/resources.css?inline";

const sections = [
  { id: "catalog", label: "资源目录" },
  { id: "books", label: "教材书架" },
  { id: "library", label: "本地资料" },
  { id: "links", label: "课程与考试范围" },
] as const;
export function ResourcesPage({
  onCourseware,
}: {
  onCourseware?: (selection: ResourceSelection) => void | Promise<void>;
}) {
  const app = useApp();
  const [reader, setReader] = useState<LocalReader>();
  const frame = useRef<HTMLDivElement>(null);
  const returnScroll = useRef(0);
  const scrollHost = () =>
    frame.current?.closest<HTMLElement>(".classmemo-tools-content");
  function openReader(view: LocalReader) {
    const host = scrollHost();
    returnScroll.current = host?.scrollTop || 0;
    setReader(view);
    if (host) host.scrollTop = 0;
  }
  function closeReader() {
    setReader(undefined);
    requestAnimationFrame(() => {
      const host = scrollHost();
      if (host) host.scrollTop = returnScroll.current;
    });
  }
  const library = useResource("teaching-resources", listResources);
  useEffect(() => {
    if (!reader || library.loading || !library.data || library.data.some(row => row.id === reader.row.id)) return;
    // A freshly downloaded book can open before its library refresh arrives.
    let active = true;
    void request<LocalReader["row"] | null>("entity.get", { id: reader.row.id }).then(row => {
      if (active && (!row || row.deletedAt)) {
        closeReader();
        app.toast("这份资料已移除，已返回目录。");
      }
    }).catch(() => {});
    return () => { active = false; };
  }, [reader, library.data, library.loading, app.toast]);
  const stored = useResource("teaching-profile", loadResourceProfile);
  const [tab, setTab] = useState<(typeof sections)[number]["id"]>(
    app.route.action === "exam-range" ? "links" : "catalog",
  );
  const [selection, setSelection] = useState<ResourceSelection>();
  const [profile, setProfile] = useState<ResourceProfile>();
  const [expanded, setExpanded] = useState(app.route.action === "exam-range");
  const op = useOperation();
  const dirty = !!selection && JSON.stringify(selection) !== JSON.stringify(profile?.value);
  useDirty(dirty);
  useEffect(() => {
    const next = stored.data;
    if (!next) return;
    const differentTeacher = next.teacher.key !== profile?.teacher.key;
    if (differentTeacher || (!dirty && (
      next.revision > (profile?.revision ?? -1) ||
      JSON.stringify(next.teacher) !== JSON.stringify(profile?.teacher)
    ))) {
      setProfile(next);
      setSelection(next.value);
      if (differentTeacher) setReader(undefined);
    }
  }, [stored.data, profile, dirty]);
  const persist = async () => {
    if (!profile || !selection) throw new Error("教学范围尚未加载。");
    if (!dirty) return selection;
    const updated = await saveResourcePreference(profile, {
      browse: browseFilters(profile.teacher, selection.stage, selection.subject),
      range: selection,
    });
    flushSync(() => setProfile(updated));
    return selection;
  };
  if (!selection || !profile)
    return stored.error ? (
      <InlineError error={stored.error} retry={stored.reload} />
    ) : (
      <Loading />
    );
  const edit = (patch: Partial<ResourceSelection>) =>
    setSelection({ ...selection, ...patch });
  const changeBook = (patch: Partial<ResourceSelection>) =>
    edit({
      ...patch,
      chapter: "",
      syllabus: "",
      knowledgePoints: [],
      resourceIds: [],
      questionIds: [],
      lessonId: undefined,
    });
  const browse = (stage: Stage, subject: string) => op.run(async () => {
    if (dirty && !(await app.confirm({
      title: "切换教学范围？",
      message: "当前范围有尚未保存的编辑。切换后将载入所选学段和学科的范围。",
      cancelLabel: "继续编辑",
      confirmLabel: "放弃编辑并切换",
    }))) return;
    const updated = await saveResourcePreference(profile, {
      ...profile.preference,
      browse: browseFilters(profile.teacher, stage, subject),
    });
    setProfile(updated);
    setSelection(updated.value);
  });
  const scopes = [
    ...new Set([selection.subject, ...subjects[selection.stage]]),
  ];
  const pick = (next: ResourceSelection) => {
    setSelection(next);
    setExpanded(true);
    app.toast("已载入当前备课范围");
  };
  return (
    <div className="teaching-resources" ref={frame}>
      {reader && (
        <DocumentFiles
          row={library.data?.find(row => row.id === reader.row.id) ?? reader.row}
          onClose={closeReader}
          onExtract={
            reader.onExtract
              ? async (file, page, original) => {
                  await reader.onExtract!(file, page, original);
                  closeReader();
                }
              : undefined
          }
        />
      )}
      <div hidden={!!reader} key={profile.teacher.key}>
        <style>{sheet}</style>
        <PageHeader
          title="学科资源中心"
          description="选题组卷、阅读教材及官方原卷。"
          actions={
            onCourseware && (
              <Button
                icon={Presentation}
                tone="primary"
                busy={op.busy}
                onClick={() =>
                  void op.run(async () => {
                    const value = await persist();
                    await onCourseware(value);
                    return true;
                  })
                }
              >
                制作课件
              </Button>
            )
          }
        />
        <Panel
          padded
          title="学段与学科"
          action={
            <Button small onClick={() => setExpanded(!expanded)}>
              {expanded ? "收起教材与范围" : "教材与教学范围"}
            </Button>
          }
        >
          <div className="resource-profile">
            <Field label="学段">
              <select
                value={selection.stage}
                disabled={op.busy}
                onChange={(e) => {
                  const stage = e.target.value as Stage;
                  const subject = subjects[stage].includes(selection.subject)
                    ? selection.subject
                    : stage === profile.teacher.stage ? profile.teacher.subject : subjects[stage][0];
                  void browse(stage, subject);
                }}
              >
                {stages.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </Field>
            <Field label="学科">
              <select
                value={selection.subject}
                disabled={op.busy}
                onChange={(e) => void browse(selection.stage, e.target.value)}
              >
                {scopes.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </Field>
            {expanded && (
              <>
                <Field label="年级">
                  <select
                    value={selection.grade}
                    onChange={(e) => changeBook({ grade: e.target.value })}
                  >
                    {[
                      ...new Set([...grades[selection.stage], selection.grade]),
                    ].map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </Field>
                <Field label="教材版本">
                  <input
                    list="edition-options"
                    value={selection.edition}
                    onChange={(e) => edit({ edition: e.target.value })}
                  />
                  <datalist id="edition-options">
                    {[
                      "人教版",
                      "人教A版",
                      "人教B版",
                      "统编版",
                      "北师大版",
                      "苏教版",
                      "沪教版",
                      "浙教版",
                      "外研版",
                      "译林版",
                      "校本专题",
                    ].map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </datalist>
                </Field>
                <Field label="册次">
                  <input
                    list="volume-options"
                    value={selection.volume}
                    onChange={(e) => edit({ volume: e.target.value })}
                  />
                  <datalist id="volume-options">
                    {[
                      "上册",
                      "下册",
                      "全一册",
                      "必修第一册",
                      "必修第二册",
                      "选择性必修第一册",
                      "专题",
                    ].map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </datalist>
                </Field>
              </>
            )}
          </div>
          {expanded && (
            <div className="form-grid mt">
              <Field label="教材章节">
                <input
                  value={selection.chapter}
                  placeholder="例如：第二章 一元一次方程"
                  onChange={(e) => edit({ chapter: e.target.value })}
                />
              </Field>
              <Field label="知识点">
                <TagInput
                  value={selection.knowledgePoints}
                  onChange={(knowledgePoints) => edit({ knowledgePoints })}
                  placeholder="用顿号分隔"
                />
              </Field>
              <Field label="教学 / 考试大纲" className="full">
                <textarea
                  value={selection.syllabus}
                  placeholder="教材页码、教学目标、考查单元及范围"
                  onChange={(e) => edit({ syllabus: e.target.value })}
                />
              </Field>
            </div>
          )}
          {(expanded || dirty) && (
            <div className="resource-summary">
              <div>
                <strong>{rangeLabel(selection)}</strong>
                <p>
                  任教 · {profile.teacher.stage}{profile.teacher.subject}　｜　已选{" "}
                  {selection.resourceIds.length} 份资料、
                  {selection.questionIds.length} 道题
                  {selection.lessonId ? "、1 节课" : ""}
                </p>
              </div>
              <div className="button-group">
                {(profile.preference.browse.stage || profile.preference.browse.subject) && (
                  <Button small disabled={op.busy}
                    onClick={() => void browse(profile.teacher.stage, profile.teacher.subject)}>
                    跟随任教设置
                  </Button>
                )}
                <Button
                  small
                  icon={Save}
                  disabled={op.busy || !dirty}
                  onClick={() => void op.run(persist, "教学范围已保存")}
                >
                  保存教学范围
                </Button>
              </div>
            </div>
          )}
        </Panel>
        <InlineError
          error={op.error || stored.error}
          retry={!op.error && stored.error ? stored.reload : undefined}
        />
        <InlineError error={library.error && (library.data?.length ? "显示上次读取的资料。本次刷新失败。" + library.error : library.error)} retry={library.reload} />
        <Tabs
          label="教学资源分类"
          options={[...sections]}
          value={tab}
          onChange={setTab}
        />
        <div hidden={tab !== "catalog"}>
          <ResourceCatalog
            selection={selection}
            library={library.data || []}
            onSaved={library.reload}
            onTopic={topic => pick({
              ...selection, chapter: topic.chapter,
              grade: topic.stage === "高中" ? selection.grade : topic.grade,
              volume: topic.volume || selection.volume,
              syllabus: [...new Set([...selection.syllabus.split("、"), ...topic.standards].filter(Boolean))].join("、"),
              knowledgePoints: [...new Set([...selection.knowledgePoints, topic.name])],
            })}
            onBooks={() => {
              setTab("books");
              scrollHost()?.scrollTo({ top: 0 });
            }}
          />
        </div>
        {tab === "books" ? (
          <TextbookShelf
            key={selection.stage + selection.subject}
            selection={selection}
            library={library.data || []}
            onSaved={library.reload}
            onRead={openReader}
          />
        ) : tab === "library" ? (
          library.data ? <Library
            selection={selection}
            library={library.data}
            loading={library.loading}
            readFailed={!!library.error}
            onSaved={library.reload}
            onRead={openReader}
            onSelect={pick}
          /> : !library.error && <Loading label="正在读取本地资料…" />
        ) : (
          tab === "links" && (
            <RangeLinks
              initialAssessmentId={
                app.route.action === "exam-range" ? app.route.id : undefined
              }
              selection={selection}
              onSelect={pick}
            />
          )
        )}
      </div>
    </div>
  );
}
