// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { maskImages, maskPoint } from '../components/image-mask';
import { diagnoses, modelDiagnosis, thinkingControl, usageSummary } from './model-tools';

it('explains each known model failure without interpolating upstream content', () => {
  expect(Object.keys(diagnoses)).toEqual(['AI_KEY','AI_BALANCE','AI_ACCESS','AI_RATE','AI_TIMEOUT']);
  for (const code of Object.keys(diagnoses)) {
    const dialog = modelDiagnosis(code,401)!;
    expect(dialog.getAttribute('aria-label')).toBe('模型错误诊断');
    expect(dialog.textContent).toContain(code+' · HTTP 401');
    expect(dialog.textContent).not.toContain('credential');
  }
  expect(modelDiagnosis('secret',401)).toBeUndefined();
  expect(modelDiagnosis('AI_KEY','secret')!.textContent).not.toContain('secret');
});

it('presents cache counts separately and identifies missing usage', () => {
  expect(usageSummary({requests:3,unreported:1,input:1000,output:20,cached:320,cacheWrite:3}))
    .toBe('输入 1,000 · 输出 20 · 缓存命中 320 · 缓存写入 3 · 1 次未返回用量');
});

it('maps fitted image strokes to bounded source pixels and refuses remote images', async () => {
  const rect = {left:50,top:100,width:300,height:200};
  expect(maskPoint(200,150,rect,1500,1000)).toEqual({x:750,y:250});
  expect(maskPoint(-50,300,rect,1500,1000)).toEqual({x:0,y:999});
  await expect(maskImages(['https://example.invalid/secret.png'])).rejects.toThrow('本机图片');
});

it('reflects the assistant session switch, can toggle it in both directions and respects a disabled input',()=>{
  let deep = false;
  const host=document.createElement('section');
  document.body.append(host);
  const control = (disabled = false) => {
    host.replaceChildren(thinkingControl(deep, disabled, value=>{deep=value;}));
    return host.querySelector<HTMLInputElement>('[role=switch]')!;
  };
  const first=control();
  expect(first.checked).toBe(false);
  first.click();
  expect(deep).toBe(true);
  const disabled=control(true);
  expect(disabled.checked).toBe(true);
  disabled.click();
  expect(deep).toBe(true);
  control().click();
  expect(deep).toBe(false);
  host.remove();
});
