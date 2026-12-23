import { ActivityComposer, ActivityPreview } from './ActivityComposer';
import { openScienceEditor } from '../components/science-editor';
import { SegmentTimer } from './LessonSegments';
import { lessonDuration, lessonPlan } from './lesson-segments';
import { PromptActions } from "../components/PromptActions";
import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  FileDown,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import { coursewareEdition, studentFigureIds, validateDeck, type CoursewareFormat, type CoursewareSlide } from '@classmemo/shared';
import { bridge, errorMessage, putEntity } from '../api';
import { useApp } from '../app-context';
import { ClassSelect, MathText } from '../components/controls';
import { Button, Dialog, Field, IconButton, InlineError, Loading, PageHeader, Panel } from '../components/ui';
import { useDirty, useOperation } from '../hooks';
import { openDeck, emptyPage } from '../resources/courseware';

type Initial = Awaited<ReturnType<typeof openDeck>>;
function TeacherFigures({slide, remove}: { slide: CoursewareSlide; remove: (id:string)=>void }) {
  if (!slide.teacherFigureIds?.length) return null;
  return <details className="deck-solution teacher-figures">
    <summary>解析图 · 仅教师可见（{slide.teacherFigureIds.length}）</summary>
    {slide.teacherFigureIds.map((id,i)=><div className="deck-figure" key={id}>
      <img alt={'解析图 '+(i+1)} loading="lazy" src={bridge().attachmentUrl(id)} />
      <IconButton label={'移除解析图 '+(i+1)} icon={Trash2} onClick={()=>remove(id)} />
    </div>)}
  </details>;
}

function StudentSlidePreview({ slide, remove }: { slide: CoursewareSlide; remove?: (id:string)=>void }) {
  return <section className="deck-preview" aria-label="学生画面预览">
    <h3 className="deck-preview-label">学生画面预览</h3>
    <MathText text={slide.title} className="deck-heading" />
    <MathText text={slide.body} />
    {slide.interactiveHtml && <ActivityPreview source={slide.interactiveHtml} />}
    {studentFigureIds(slide).map((id,i) => <div className="deck-figure" key={id}>
      <img alt="课堂题图" src={bridge().attachmentUrl(id)} />
      {remove && <IconButton label={'移除题图 '+(i+1)} icon={Trash2} onClick={()=>remove(id)} />}
    </div>)}
  </section>;
}

function ExportPreview({ slides, initialPage, format }: { slides: CoursewareSlide[]; initialPage: number; format: CoursewareFormat }) {
  const [page, setPage] = useState(initialPage);
  const [open, setOpen] = useState(false);
  return <details className="deck-export-preview" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>核对学生可见内容</summary>
    {open && <>
      <StudentSlidePreview slide={coursewareEdition(slides[page],format === 'pptx' ? 'student-pptx' : format)} />
      {slides.length > 1 && <div className="deck-preview-pager">
        <IconButton icon={ChevronLeft} label="预览上一页" disabled={page === 0} onClick={() => setPage(page - 1)} />
        <span aria-live="polite">第 {page + 1} 页，共 {slides.length} 页</span>
        <IconButton icon={ChevronRight} label="预览下一页" disabled={page + 1 === slides.length} onClick={() => setPage(page + 1)} />
      </div>}
    </>}
  </details>;
}

export function CoursewarePage() {
  const app = useApp();
  const [loaded, setLoaded] = useState<Initial>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const initialClass = useRef(app.selectedClassId);
  useEffect(() => {
    let live = true;
    setLoaded(undefined);
    setError('');
    void openDeck(app.route.id, app.route.material, initialClass.current)
      .then((data) => {
        if (live) setLoaded(data);
      })
      .catch((e) => {
        if (live) setError(errorMessage(e));
      });
    return () => {
      live = false;
    };
  }, [app.route.id, app.route.material, retry]);
  if (error)
    return (
      <InlineError error={error} retry={() => setRetry((i) => i + 1)} />
    );
  return loaded ? <Editor initial={loaded} /> : <Loading />;
}
function Editor({ initial }: { initial: Initial }) {
  const app = useApp(),
    op = useOperation();
  const [original, setOriginal] = useState(initial.original);
  const [lesson, setLesson] = useState(initial.lesson);
  const [baseline, setBaseline] = useState(JSON.stringify(initial.lesson));
  // Scheduled lessons can use the inferred plan without rewriting the saved lesson.
  const hasTiming = !!lesson.segments?.length || !!lessonDuration(lesson);
  const [timed,setTimed] = useState(app.route.action === 'timed' && hasTiming);
  const [index, setIndex] = useState(() => {
    const id = timed && initial.lesson.segments?.[0]?.slideId;
    return id ? Math.max(0, initial.lesson.slides.findIndex(p => p.id===id)) : 0;
  });
  const [activity,setActivity] = useState<'add'|'edit'>();
  const [suggestion, setSuggestion] = useState('');
  const [exportOpen, setExportOpen] = useState(false);
  const [format, setFormat] = useState<Exclude<CoursewareFormat, 'student-pptx'>>('pptx');
  const [includeNotes, setIncludeNotes] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const selected = lesson.slides[index];
  useDirty(JSON.stringify(lesson) !== baseline || !!suggestion);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      abort.current?.abort();
    };
  }, []);
  const changePage = (part: Partial<CoursewareSlide>) =>
    setLesson((l) => ({ ...l, slides: l.slides.map((p, i) => (i === index ? { ...p, ...part } : p)) }));
  const selectPage = (i: number) => {
    setIndex(i);
    setSuggestion('');
  };
  const move = (direction: number) => {
    const list = [...lesson.slides],
      dest = index + direction;
    [list[index], list[dest]] = [list[dest], list[index]];
    setLesson({ ...lesson, slides: list });
    selectPage(dest);
  };
  const save = () =>
    op.run(async () => {
      validateDeck(lesson);
      if (!lesson.date) throw Error('请选择授课日期。');
      const saved = await putEntity(
        'lesson',
        {
          ...lesson,
          ...(lesson.teachingRange
            ? { teachingRange: { ...lesson.teachingRange, subject: lesson.subject || '' } }
            : {}),
        },
        original,
      );
      setOriginal(saved);
      setBaseline(JSON.stringify(lesson));
      app.refresh();
    }, '课件已保存到这节课程');
  const pagePrompt = () => [
    {
      role: 'system',
      content:
        '你帮助教师备课。根据给定学科、教学范围和本页内容，写这一张幻灯片可直接给学生阅读的正文。保留准确的题干和条件，不透露参考答案，不虚构教材引文。只输出正文，可使用 LaTeX。',
    },
    {
      role: 'user',
      content: JSON.stringify({
        学科: lesson.subject,
        课题: lesson.title,
        章节: lesson.chapter,
        范围: lesson.syllabus,
        知识点: lesson.knowledgePoints,
        标题: selected.title,
        正文: selected.body,
      }),
    },
  ];
  const generate = () =>
    op.run(async () => {
      const model = (
        window as unknown as {
          AIC?: {
            complete(
              messages: { role: string; content: string }[],
              options: { signal: AbortSignal },
            ): Promise<string>;
          };
        }
      ).AIC;
      if (!model?.complete) throw Error('请先在模型与语音中配置文本模型。');
      const controller = new AbortController();
      abort.current = controller;
      try {
        const result = await model.complete(
          pagePrompt(),
          { signal: controller.signal },
        );
        if (result.length > 12000 || !result.trim())
          throw Error('模型返回的正文过长或为空，请缩小本页范围重试。');
        if (mounted.current) setSuggestion(result);
      } finally {
        abort.current = null;
      }
    });
  return (
    <>
      <PageHeader
        title="制作课件"
        description={[lesson.subject, lesson.chapter, lesson.date].filter(Boolean).join(' · ')}
        actions={
          <>
            {!timed && hasTiming && <Button disabled={op.busy} onClick={()=>{
              const id=lesson.segments?.[0]?.slideId;
              const dest=id ? lesson.slides.findIndex(p=>p.id===id) : -1;
              if (dest>=0) selectPage(dest);
              setTimed(true);
            }}>分环节倒计时</Button>}
            <Button icon={FileDown} disabled={op.busy} onClick={() => { op.clearError(); setIncludeNotes(false); setExportOpen(true); }}>导出课件</Button>
            <Button tone="primary" icon={Save} busy={op.busy} onClick={() => void save()}>
              保存课件
            </Button>
          </>
        }
      />
      {activity && <ActivityComposer base={selected} add={activity==='add'} close={()=>setActivity(undefined)}
        accept={page=>{
          if (activity==='add') {
            setLesson(l=>({...l,slides:[...l.slides,page]}));
            selectPage(lesson.slides.length);
          } else changePage(page);
          setActivity(undefined);
        }} />}
      {exportOpen && <Dialog title="导出课件" narrow busy={op.busy} onClose={() => { op.clearError(); setExportOpen(false); }}
        footer={<>
          <Button disabled={op.busy} onClick={() => { op.clearError(); setExportOpen(false); }}>取消</Button>
          <Button tone="primary" icon={FileDown} busy={op.busy} onClick={() => void op.run(async () => {
            const exportFile = bridge().exportCourseware;
            if (!exportFile) throw Error('当前版本无法导出课件。');
            validateDeck(lesson);
            const edition = format === 'pptx' && !includeNotes ? 'student-pptx' : format;
            const slides = lesson.slides.map(page=>coursewareEdition(page,edition));
            const result = await exportFile({ title: lesson.title, slides }, edition);
            if (!result.cancelled) {
              setExportOpen(false);
              app.toast(format === 'pptx' && includeNotes ? '教师版课件已导出' : format.toUpperCase() + ' 学生课件已导出');
            }
          })}>导出 {format.toUpperCase()}</Button>
        </>}>
        <Field label="文件格式" hint={format === 'pptx' ? '带到教室后，用 WPS 或 PowerPoint 打开。'
          : format === 'html' ? '供学生离线浏览，公式和题图保存在同一个网页文件中。' : '只含学生可见的内容，可离线阅读或打印。'}>
          <select value={format} disabled={op.busy} onChange={e => setFormat(e.target.value as typeof format)}>
            <option value="pptx">PowerPoint · 可编辑</option>
            <option value="pdf">PDF · 学生版</option>
            <option value="html">单文件 HTML · 学生版</option>
          </select>
        </Field>
        {lesson.slides.some(s=>s.interactiveHtml) && <p className="field-hint">{format === 'html'
          ? '互动页可在浏览器中离线操作。'
          : '互动页将显示初始值和取值对照。要操作滑杆，请选择单文件 HTML。'}</p>}
        {format === 'pptx' && <label className="checkbox-label"><input type="checkbox" checked={includeNotes} disabled={op.busy}
          onChange={event => setIncludeNotes(event.target.checked)} />附上教师备注和参考答案</label>}
        {format === 'pptx' && includeNotes && <p role="status" className="field-hint">拿到这份文件的人可以查看备注和参考答案。</p>}
        <ExportPreview slides={lesson.slides} initialPage={index} format={format} />
        <InlineError error={op.error} />
      </Dialog>}
      {!exportOpen && <InlineError error={op.error} />}
      {timed && hasTiming && <SegmentTimer rows={lessonPlan(lesson)} slides={lesson.slides} busy={op.busy}
        jump={selectPage} end={()=>setTimed(false)} />}
      <fieldset disabled={op.busy} className="deck-fields">
        <div className="form-grid mb">
          <Field label="课件名称">
            <input
              maxLength={120}
              value={lesson.title}
              onChange={(e) => setLesson({ ...lesson, title: e.target.value })}
            />
          </Field>
          <Field label="学科">
            <input
              value={lesson.subject || ''}
              onChange={(e) => setLesson({ ...lesson, subject: e.target.value })}
            />
          </Field>
          <ClassSelect
            value={lesson.classId || ''}
            onChange={(id) => setLesson({ ...lesson, classId: id || undefined })}
          />
          <Field label="授课日期">
            <input
              type="date"
              required
              value={lesson.date}
              onChange={(e) => setLesson({ ...lesson, date: e.target.value })}
            />
          </Field>
        </div>
        <div className="deck-layout">
          <Panel title="幻灯片" padded>
            <nav className="deck-pages" aria-label="幻灯片列表">
              {lesson.slides.map((slide, i) => (
                <button
                  type="button"
                  key={i}
                  aria-current={index === i ? 'page' : undefined}
                  onClick={() => selectPage(i)}
                >
                  {i + 1}. {slide.title || '无标题'}
                </button>
              ))}
            </nav>
            <Button
              small
              icon={Plus}
              disabled={lesson.slides.length >= 100}
              onClick={() => {
                setLesson({ ...lesson, slides: [...lesson.slides, emptyPage()] });
                selectPage(lesson.slides.length);
              }}
            >
              添加一页
            </Button>
            <Button small icon={Plus} className="mt-sm" disabled={lesson.slides.length>=100}
              onClick={()=>setActivity('add')}>添加互动页</Button>
          </Panel>
          <Panel padded>
            <div className="row between mb">
              <strong>第 {index + 1} 页</strong>
              <div className="button-group">
                <IconButton label="上移一页" icon={ArrowUp} disabled={index === 0} onClick={() => move(-1)} />
                <IconButton
                  label="下移一页"
                  icon={ArrowDown}
                  disabled={index === lesson.slides.length - 1}
                  onClick={() => move(1)}
                />
                <IconButton
                  label="删除本页"
                  icon={Trash2}
                  disabled={lesson.slides.length === 1}
                  onClick={async () => {
                    if (
                      await app.confirm({
                        title: '删除这页幻灯片？',
                        message: selected.title || '本页内容将从课件移除。',
                        confirmLabel: '删除本页',
                        danger: true,
                      })
                    ) {
                      setLesson({ ...lesson, slides: lesson.slides.filter((_, i) => i !== index),
                        segments: lesson.segments?.map(r=>selected.id && r.slideId===selected.id ? {...r,slideId:undefined} : r) });
                      selectPage(Math.min(index, lesson.slides.length - 2));
                    }
                  }}
                />
              </div>
            </div>
            <Field label="本页标题">
              <input
                maxLength={120}
                value={selected.title}
                onChange={(e) => changePage({ title: e.target.value })}
              />
            </Field>
            <Field label="学生可见正文">
              <textarea
                maxLength={12000}
                rows={5}
                value={selected.body}
                onChange={(e) => changePage({ body: e.target.value })}
              />
            </Field>
            <div className="button-group">
              <Button small onClick={() => void generate()}>AI 拟写本页</Button>
              <PromptActions disabled={op.busy} failed={!!op.error} prompt={() => pagePrompt().map(m => m.content).join('\n\n')} />
            </div>
            {suggestion && (
              <section className="notice mt-sm">
                <strong>待确认的 AI 草稿</strong>
                <MathText text={suggestion} />
                <Button
                  small
                  onClick={() => {
                    changePage({ body: suggestion });
                    setSuggestion('');
                  }}
                >
                  采用本稿
                </Button>{' '}
                <Button small onClick={() => setSuggestion('')}>
                  舍弃
                </Button>
              </section>
            )}
            <Field label="教师备注 · 答案与讲解">
              <textarea
                maxLength={12000}
                rows={3}
                value={selected.notes}
                onChange={(e) => changePage({ notes: e.target.value })}
              />
            </Field>
            <details className="deck-solution" key={index}>
              <summary>参考答案{selected.revealText?.trim() ? ' · 已填写' : ' · 选填'}</summary>
              <Field label="本题参考答案" hint="仅在导出 PPTX 并勾选「附上教师备注和参考答案」时写入备注。">
                <textarea rows={2} maxLength={12000} value={selected.revealText ?? ''}
                  onChange={e => changePage({revealText:e.target.value})} />
              </Field>
            </details>
            <TeacherFigures key={'figures-'+index} slide={selected} remove={id=>
              changePage({teacherFigureIds:selected.teacherFigureIds?.filter(value=>value!==id)})} />
            <div className="button-group">
              {selected.interactiveHtml && <Button small onClick={()=>setActivity('edit')}>修改互动页</Button>}
              <Button small disabled={(selected.figureIds?.length || 0) >= 4} onClick={() =>
                openScienceEditor(bridge(), (student, teacher) => {
                  changePage({
                    figureIds: [...new Set([...(selected.figureIds || []), student])],
                    ...(teacher ? {teacherFigureIds:[...new Set([...(selected.teacherFigureIds || []), teacher])]} : {}),
                  });
                })}>数理化作图</Button>
              {selected.figureIds?.length === 4 && <span className="field-hint">本页已有 4 张题图，请另加一页。</span>}
            </div>
            <StudentSlidePreview slide={selected} remove={id=>
              changePage({figureIds:selected.figureIds?.filter(value=>value!==id)})} />
          </Panel>
        </div>
        {!!initial.sources.length && (
          <p className="field-hint">备课资料　{initial.sources.map((r) => r.title).join('、')}</p>
        )}
      </fieldset>
      {op.busy && abort.current && (
        <Button small onClick={() => abort.current?.abort()}>
          停止生成
        </Button>
      )}
    </>
  );
}
