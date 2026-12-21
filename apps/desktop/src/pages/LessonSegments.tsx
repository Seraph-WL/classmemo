import { useEffect, useState } from 'react';
import { Pause, Play, Plus, RotateCcw, Timer, X } from 'lucide-react';
import { formatTimer, timerMillis, type CoursewareSlide, type LessonData, type LessonSegment } from '@classmemo/shared';
import { Button, IconButton } from '../components/ui';
import { fitMinutes, lessonDuration, lessonPlan, modes, segmentClock, segmentStatus, segmentSummary } from './lesson-segments';

export function LessonSegments({ data, defaultSubject, change, start, busy }: {
  data: LessonData; defaultSubject: string; change: (lesson: LessonData) => void; start: () => void; busy: boolean;
}) {
  const duration = lessonDuration(data);
  const target = duration ?? 45;
  const rows = lessonPlan(data, defaultSubject);
  const { total, delta, overflow } = segmentSummary(rows, target);
  const invalid = rows.some(r => !Number.isInteger(r.minutes) || r.minutes < 1 || r.minutes > 1440);
  const [before, setBefore] = useState<Pick<LessonData, 'segments'|'lessonType'>>();
  const setRows = (segments: LessonSegment[], slides = data.slides) => {
    change({ ...data, segments, slides });
    setBefore(undefined);
  };
  const update = (index: number, patch: Partial<LessonSegment>, slides = data.slides) =>
    setRows(rows.map((row,i) => index === i ? {...row,...patch} : row), slides);
  function bind(index:number, value:string) {
    if (!value) { update(index,{slideId:undefined}); return; }
    const id = data.slides![Number(value)].id || crypto.randomUUID();
    update(index, {slideId:id}, data.slides!.map((s,i)=>i === Number(value) ? {...s,id} : s));
  }
  const snapshot = () => setBefore({ segments:data.segments, lessonType:data.lessonType });
  return <section className="lesson-plan full" aria-label="环节时间安排">
    <div className="lesson-plan-summary">
      <strong className={overflow ? 'over' : ''} role="status">
        {total} / {target} 分钟{duration ? '' : '（暂按 45 分钟）'} · {invalid ? '检查时长' : overflow ? '超时 ' + delta + ' 分钟' : delta ? '还剩 ' + -delta + ' 分钟' : '正好'}
      </strong>
      {delta !== 0 && !invalid && rows.length <= target && <Button small onClick={()=>{
        snapshot(); change({...data,segments:fitMinutes(rows,target)});
      }}>按比例调到正好</Button>}
      {before && <Button small tone="ghost" onClick={()=>{change({...data,...before});setBefore(undefined);}}>撤销调整</Button>}
      <Button small icon={Timer} disabled={busy || invalid || rows.some(r => !r.name.trim())} onClick={start}
        title="保存教案，在课件控台开始第一个环节">分环节倒计时</Button>
    </div>
    <div className={'lesson-timebar'+(overflow?' over':'')} aria-hidden>
      {rows.map((row,i)=><span key={i} style={{flexGrow:row.minutes}} title={row.name+' · '+row.minutes+' 分钟'} />)}
      {delta < 0 && <i style={{flexGrow:-delta}} />}
    </div>
    <details className="lesson-plan-steps">
      <summary><span>{rows.map(r=>r.name+' '+r.minutes+'′').join('　')}</span><b>调整环节</b></summary>
      <div className="lesson-plan-tools">
        <label>课型模板
          <select aria-label="课型模板" value={data.segments ? '' : data.lessonType || '新授课'} onChange={e=>{
            snapshot();
            change({...data, lessonType:e.target.value as LessonData['lessonType'], segments:undefined});
          }}>
            {data.segments && <option value="" disabled>自定义</option>}
            {modes.map(mode=><option key={mode}>{mode}</option>)}
          </select>
        </label>
        <span>{data.slides?.length ? '进入环节时跳到绑定页' : '制作课件后可绑定对应页'}</span>
        <Button small icon={Plus} disabled={rows.length>=24} onClick={()=>setRows([...rows,{name:'课堂活动',minutes:Math.max(1,-delta)}])}>添加环节</Button>
      </div>
      {rows.map((row,i)=>{
        const bound = row.slideId ? data.slides?.findIndex(s=>s.id===row.slideId) : -1;
        return <div key={i} className="lesson-step">
          <span>{i+1}</span>
          <input maxLength={40} aria-label={'环节 '+(i+1)+' 名称'} value={row.name} onChange={e=>update(i,{name:e.target.value})} />
          <input type="number" min={1} max={1440} aria-label={'环节 '+(i+1)+' 分钟'} value={row.minutes || ''}
            onChange={e=>update(i,{minutes:Math.max(0,Math.min(1440,Number(e.target.value)))})} />
          <span>分钟</span>
          {!!data.slides?.length && <select aria-label={'环节 '+(i+1)+' 课件页'} value={bound == null || bound < 0 ? '' : bound} onChange={e=>bind(i,e.target.value)}>
            <option value="">不自动跳页</option>
            {data.slides.map((s,j)=><option key={j} value={j}>第 {j+1} 页 · {s.title || '无标题'}</option>)}
          </select>}
          <IconButton icon={X} label={'移除环节 '+(i+1)} disabled={rows.length===1} onClick={()=>setRows(rows.filter((_,j)=>j!==i))}/>
        </div>;
      })}
      {(invalid || rows.length>target) && <p className="field-hint">每个环节至少 1 分钟，请调整时长或合并环节。</p>}
    </details>
  </section>;
}

export function SegmentTimer({ rows, slides, jump, end, busy }: {
  rows: LessonSegment[]; slides: CoursewareSlide[]; jump: (index:number)=>void; end:()=>void; busy:boolean;
}) {
  const [index,setIndex] = useState(0);
  const [now,setNow] = useState(Date.now);
  const [clock,setClock] = useState(()=>segmentClock(rows[0].minutes,now));
  const { seconds, ending, finished } = segmentStatus(clock,now);
  const running = clock.runningSince !== null && !finished;
  useEffect(()=>{
    if (!running) return;
    const tick = () => setNow(Date.now());
    const id = window.setInterval(tick,250);
    document.addEventListener('visibilitychange',tick);
    return ()=>{clearInterval(id);document.removeEventListener('visibilitychange',tick);};
  },[running]);
  const current = rows[index];
  const bound = current.slideId ? slides.findIndex(p=>p.id===current.slideId) : -1;
  function begin(i:number) {
    const t = Date.now();
    setIndex(i); setNow(t); setClock(segmentClock(rows[i].minutes,t));
    const dest = rows[i].slideId ? slides.findIndex(p=>p.id===rows[i].slideId) : -1;
    if (dest>=0) jump(dest);
  }
  return <section className="lesson-clock" aria-label="分环节倒计时">
    <select aria-label="当前环节" value={index} disabled={busy} onChange={e=>begin(Number(e.target.value))}>
      {rows.map((r,i)=><option value={i} key={i}>{i+1}. {r.name}</option>)}
    </select>
    <time role="timer" className={ending || finished?'over':''}>{formatTimer(seconds)}</time>
    <span role="status">{finished?'时间到':!running?'已暂停':ending?'还剩 30 秒以内':''}</span>
    {!finished && <IconButton label={running?'暂停计时':'继续计时'} icon={running?Pause:Play} onClick={()=>{
      const t=Date.now(); setNow(t); setClock({...clock,milliseconds:timerMillis(clock,t),runningSince:running?null:t});
    }}/>}
    <IconButton label="重新计时" disabled={busy} icon={RotateCcw} onClick={()=>begin(index)}/>
    {bound>=0 && <Button small disabled={busy} onClick={()=>jump(bound)}>到第 {bound+1} 页</Button>}
    {index+1<rows.length && <Button small disabled={busy} tone="primary" onClick={()=>begin(index+1)}>下一环节</Button>}
    <Button small tone="ghost" onClick={end}>结束计时</Button>
  </section>;
}
