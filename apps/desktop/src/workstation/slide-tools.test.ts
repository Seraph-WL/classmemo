import { expect, it } from 'vitest';
import { coursewareEdition, sanitizeClassroomSnapshot, studentFigureIds, validateDeck } from '@classmemo/shared';
import { renderPresentation } from './presentation';
import { studentSlide } from './slide-projector';
import { exercisePages } from '../resources/courseware';

const [exercise] = exercisePages({type:'short',stem:'已知三角形，求第三个角。',answer:'40°',explanation:'教师讲解',source:'内部来源',figureAttachmentIds:[]},1);
it('projects only the explicitly revealed answer and never derives it from notes', () => {
  const payload = studentSlide(exercise, '第一节', []);
  expect(payload).toEqual({kind:'slide',view:'student',title:exercise.title,message:exercise.body,className:'第一节',figures:[]});
  const polluted = {...payload, notes:'教师备注', answer:'不可见', revealText:'未揭示', original:exercise};
  expect(sanitizeClassroomSnapshot(polluted)).toEqual(payload);
  expect(studentSlide(exercise,'第一节',[],true)).toEqual({...payload,revealedAnswer:'40°'});
  expect(studentSlide({...exercise,revealText:undefined},'第一节',[],true)).toEqual(payload);
});

it('preserves 2–6 team scores through reveal / hide and page turns, clears them on leaving slides', () => {
  const root = document.createElement('main');
  const first = studentSlide(exercise,'第一节',[]);
  renderPresentation(root,first);
  root.querySelector<HTMLButtonElement>('[aria-label=小组计分]')!.click();
  const select = root.querySelector('select')!;
  expect([...select.options].map(o=>o.value)).toEqual(['2','3','4','5','6']);
  select.value = '6'; select.dispatchEvent(new Event('change'));
  const value = () => root.querySelectorAll('output')[5].textContent;
  root.querySelector<HTMLButtonElement>('[aria-label="第 6 组 加一分"]')!.click();
  expect(value()).toBe('1');
  const activeCanvas = root.querySelector("canvas");
  renderPresentation(root, studentSlide(exercise,'第一节',[],true));
  expect(root.textContent).toContain('40°');
  expect(root.querySelector('canvas')).toBe(activeCanvas);
  expect(value()).toBe('1');
  renderPresentation(root, first);
  expect(root.textContent).not.toContain('40°');
  renderPresentation(root,{...first,title:'下一页'});
  expect(value()).toBe('1');
  renderPresentation(root,{kind:'blank',view:'student',title:'',className:''});
  expect(root.childElementCount).toBe(0);
  renderPresentation(root,first);
  expect(root.querySelector('select')!.value).toBe('4');
  expect(root.querySelector('.projection-teams')!.hasAttribute('hidden')).toBe(true);
});

it('does not turn a draft or raw photo into an exercise page',()=>{
  const item = {type:'short' as const,stem:'原图待确认',answer:'解答'};
  expect(()=>exercisePages({...item,reviewed:false},1)).toThrow('尚未校对');
  expect(()=>exercisePages({...item,source:'photo-inbox'},2)).toThrow('尚未校对');
});

it('keeps auxiliary graphics on the controller and filters duplicate private IDs before reading images', () => {
  const [slide] = exercisePages({
    type:'short', stem:'连接两点', answer:'解答', figureAttachmentIds:['base','auxiliary'], answerFigureAttachmentIds:['auxiliary'],
  }, 1);
  expect(slide.teacherFigureIds).toEqual(['auxiliary']);
  expect(slide.figureIds).toEqual(['base']);
  const polluted = {...slide, figureIds:['base','auxiliary']};
  expect(studentFigureIds(polluted)).toEqual(['base']);
  expect(()=>validateDeck({title:'试讲',slides:[polluted]})).toThrow('与学生题图重复');
  for (const format of ['pdf','html','student-pptx','pptx'] as const) {
    const plain = coursewareEdition(polluted,format);
    expect(plain.figureIds).toEqual(['base']);
    expect(plain).not.toHaveProperty('teacherFigureIds');
    expect(JSON.stringify(plain)).not.toContain('auxiliary');
  }
  expect(JSON.stringify(studentSlide(slide,'试讲',['data:image/png;base64,AAAA'],true))).not.toContain('auxiliary');
});
