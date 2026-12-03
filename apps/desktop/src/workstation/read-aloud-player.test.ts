import { afterEach, expect, it, vi } from 'vitest';
import { sanitizeClassroomSnapshot } from '@classmemo/shared';
import { englishSentences } from './read-aloud-material';
import { renderPresentation } from './presentation';

afterEach(() => { window.dispatchEvent(new Event('pagehide')); vi.useRealTimers(); vi.unstubAllGlobals(); });
const safe = sanitizeClassroomSnapshot({kind:'read-aloud',view:'student',title:'Morning',className:'一班',
  sentences:['Good morning.', 'Welcome back.'], message:'教师私密备注', students:[{id:'private'}]});

function run(voices: SpeechSynthesisVoice[]) {
  vi.useFakeTimers();
  class Utterance {
    onend?: () => void;
    onerror?: (event: {error: string}) => void;
    constructor(public text: string) {}
  }
  const spoken: Utterance[] = [];
  const speech = Object.assign(new EventTarget(), {getVoices: () => voices, cancel: vi.fn(),
    speak: (u: Utterance) => { spoken.push(u); }});
  vi.stubGlobal('SpeechSynthesisUtterance', Utterance);
  vi.stubGlobal('speechSynthesis', speech);
  const root = document.createElement('div');
  renderPresentation(root,safe);
  const button = (key: string) => root.querySelector<HTMLButtonElement>('[data-' + key + ']')!;
  const text = () => root.querySelector('[data-line]')?.textContent;
  return {root,button,text,spoken,speech};
}
const voice = {lang:'en-US',localService:true} as SpeechSynthesisVoice;

it('splits real sentences and projects just the selected public material', () => {
  expect(englishSentences(['Hello, class! Nice to see you.','Ready?'])).toEqual(['Hello, class!','Nice to see you.','Ready?']);
  expect(safe).not.toHaveProperty('students'); expect(safe).not.toHaveProperty('message');
  expect(() => sanitizeClassroomSnapshot({...safe, sentences:['A'.repeat(601)]})).toThrow();
});
it('leaves time for pupils to repeat and ignores late speech after pause or replacement', () => {
  const {root,button,spoken,speech,text} = run([voice]);
  expect(spoken[0].text).toBe('Good morning.');
  spoken[0].onend!();
  expect(root.querySelector('[data-phase]')!.textContent).toContain('跟读');
  vi.advanceTimersByTime(2699);
  expect(text()).toBe('Good morning.');
  vi.advanceTimersByTime(1);
  expect(text()).toBe('Welcome back.');
  const late = spoken[1].onend!;
  button('play').click(); late(); vi.advanceTimersByTime(15000);
  expect(button('play').textContent).toBe('继续领读');
  button('play').click(); expect(spoken.at(-1)?.text).toBe('Welcome back.');
  renderPresentation(root, safe); expect(spoken).toHaveLength(3);
  renderPresentation(root,{kind:'blank',view:'student',title:'',className:''});
  vi.advanceTimersByTime(15000);
  expect(speech.cancel).toHaveBeenCalled(); expect(root.textContent).toBe('');
  expect(spoken).toHaveLength(3);
});
it('runs timed reading offline with only remote voices and can stop, restart and skip', () => {
  const {root,button,text,spoken} = run([{...voice,localService:false}]);
  expect(spoken).toHaveLength(0); expect(root.textContent).toContain('没有可用的英语语音');
  vi.advanceTimersByTime(2700); expect(text()).toBe('Welcome back.');
  button('stop').click(); vi.advanceTimersByTime(20000); expect(text()).toBe('');
  button('play').click(); expect(text()).toBe('Good morning.');
  button('next').click(); expect(text()).toBe('Welcome back.');
  button('prev').click(); expect(text()).toBe('Good morning.');
});
it('recovers from autoplay restrictions with a tap on the classroom display', () => {
  const {button,spoken} = run([voice]); spoken[0].onerror!({error:'not-allowed'});
  expect(button('play').textContent).toBe('开始领读');
  button('next').click();
  expect(button('play').textContent).toBe('开始领读');
  vi.advanceTimersByTime(15000); expect(spoken).toHaveLength(1);
  button('play').click(); expect(spoken[1].text).toBe('Welcome back.');
});

it('allows a teacher to browse sentences while paused without starting speech or the next timer', () => {
  const {button,spoken,text} = run([voice]);
  button('play').click();
  button('next').click();
  expect(text()).toBe('Welcome back.');
  button('prev').click();
  vi.advanceTimersByTime(20000);
  expect(text()).toBe('Good morning.');
  expect(button('play').textContent).toBe('继续领读');
  expect(spoken).toHaveLength(1);
  button('play').click();
  expect(spoken[1].text).toBe('Good morning.');
});
