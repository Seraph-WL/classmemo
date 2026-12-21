import { expect, it } from 'vitest';
import { coursewareEdition, activityExample, activityPrompt, compileActivity, sanitizeClassroomSnapshot, unwrapActivityResponse, validateDeck } from '@classmemo/shared';
import { activityDocument, offlineActivityFrame, registerPreview, releasePreview, activityResponse } from './activity-file';

it('compiles a single declarative page deterministically with a script-only sandbox and a fixed hashed program', async () => {
  const doc = activityDocument(activityExample);
  expect(doc).toBe(activityDocument(activityExample));
  expect(doc).toContain("script-src 'sha256-");
  expect(doc).toContain("connect-src 'none'");
  const file = new DOMParser().parseFromString(offlineActivityFrame(activityExample),'text/html');
  const frame = file.querySelector('iframe')!;
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
  expect(frame.getAttribute('srcdoc')).toBe(doc);
  expect(doc).not.toMatch(/https?:|classmemo:|data-expr|data-plot/);
  const url = registerPreview(activityExample);
  const result = activityResponse(new Request(url));
  expect(result.headers.get('Content-Security-Policy')).toContain('sandbox allow-scripts;');
  expect(await result.text()).toBe(doc);
  releasePreview(url);
  expect(activityResponse(new Request(url)).status).toBe(404);
});

it('rejects executable markup, navigation, hidden inputs, inline handlers and broken values before save and before projection',()=>{
  const cases = [
    '<script>bad()</script>','<iframe></iframe>','<a href="https://example.org">链接</a>',
    '<button data-step="1" onclick="bad()">点击</button>','<style>body{display:none}</style>',
    '<input type="hidden">','<meta http-equiv="refresh">','<div></div>','<!-- private -->',
    '<p style="display:none">secret</p>','<span src="classmemo://attachment/secret"></span>',
  ].map(t=>activityExample.replace('</main>',t+'</main>'));
  cases.push(activityExample.replace('x^2','sqrt(-1)'),activityExample.replace('x^2','constructor(x)'),
    activityExample.replace('0.5','0.0001'),activityExample.repeat(3));
  for (const interactiveHtml of cases) {
    const slide = {title:'练习',body:'',notes:'',interactiveHtml};
    expect(()=>validateDeck({title:'课堂',slides:[slide]})).toThrow();
    expect(()=>sanitizeClassroomSnapshot({kind:'slide',view:'student',className:'数学',...slide})).toThrow();
    expect(()=>activityDocument(interactiveHtml)).toThrow();
  }
});

it('supports revising a prior activity without interpolating notes or answers',()=>{
  const revised = activityExample.replace('x^2','2*x').replace('面积为','周长的一半为');
  const material = activityPrompt('几何','观察边长变化',revised,'改成周长');
  expect(material).toContain(revised);
  expect(material).toContain('改成周长');
  expect(compileActivity(unwrapActivityResponse('```html\n'+revised+'\n```')).html).toContain('data-values="0,1,2,3,4,5,6,7');
});

it('keeps worked values in print editions and projects teacher-only fields out before student export',()=>{
  const page = {title:'正方形',body:'观察面积',notes:'PRIVATE',revealText:'ANSWER',interactiveHtml:activityExample,figureIds:['demo']};
  const html = coursewareEdition(page,'html');
  expect(html.interactiveHtml).toBe(activityExample);
  for (const edition of [html,coursewareEdition(page,'pdf'),coursewareEdition(page,'student-pptx')]) {
    expect(JSON.stringify(edition)).not.toMatch(/PRIVATE|ANSWER|revealText/);
    expect(edition.notes).toBe('');
    if (!edition.interactiveHtml) {
      expect(edition.body).toContain('面积为 9 平方厘米');
      expect(edition.body).toContain('x = 10　→　100');
      expect(edition.body).not.toMatch(/input|data-expr|缩小/);
      expect(coursewareEdition(edition,'pdf')).toEqual(edition);
    }
  }
  expect(coursewareEdition(page,'pptx')).toMatchObject({notes:'PRIVATE',revealText:'ANSWER'});
});
