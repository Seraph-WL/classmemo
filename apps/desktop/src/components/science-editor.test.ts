import { it, expect } from 'vitest';
import { plotExpression, renderScienceFigures } from '@classmemo/shared';
import { scienceTemplates } from './science-templates';

it('uses a bounded math grammar with conventional power precedence', () => {
  expect(plotExpression('-x^2 + 2*x - 1')(4)).toBe(-9);
  expect(plotExpression('2^3^2')(0)).toBe(512);
  expect(plotExpression('sin(pi/2) + sqrt(abs(x))')(-4)).toBe(3);
  for (const expr of ['random()', 'this.x', 'x.constructor()', 'sin(x);1', 'x = 2', '', '1 2', '2..3', 'x'.repeat(250), '-'.repeat(130)+'1'])
    expect(() => plotExpression(expr)).toThrow('非法表达式');
});

it.each(Object.entries(scienceTemplates))('%s generates the same SVG on each render with no hidden teaching layer', (_name, spec) => {
  const svg = renderScienceFigures(JSON.stringify(spec));
  const repeated = renderScienceFigures(JSON.stringify(spec));
  expect(svg).toEqual(repeated);
  const root = new DOMParser().parseFromString(svg.student,'image/svg+xml');
  expect(root.querySelector('parsererror,script,foreignObject,[href],[style]')).toBeNull();
  expect(root.querySelector('circle,path')).not.toBeNull();
  expect(svg.student).not.toMatch(/stroke-dasharray|NaN|Infinity|#b23919/);
  if ('solution' in spec) expect(svg.solution).toContain('stroke-dasharray');
});
it('rejects scriptable attributes, unsafe labels, illegal elements and hidden bad layers', () => {
  const objects = [{kind:'point',at:[0,0]}];
  for (const item of [{kind:'line',onclick:'alert(1)'},{kind:'point',at:[1,1],label:'<script>'},
    {kind:'circle',radius:-1,center:[0,0]},{kind:'foreignObject'},{kind:'function',expr:'globalThis.example(x)'}])
    expect(() => renderScienceFigures(JSON.stringify({objects,solution:[item]}))).toThrow();
  expect(() => renderScienceFigures('{"objects":[],"__proto__":{}}')).toThrow('越权属性');
  expect(renderScienceFigures(JSON.stringify({objects:[{kind:'function',expr:'1/x'}]})).student).not.toMatch(/NaN|Infinity/);
});
