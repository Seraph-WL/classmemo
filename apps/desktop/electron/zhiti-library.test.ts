// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openZhitiLibrary, convertZhitiQuestion } from './zhiti-library';
import type { ZhitiPaper } from '@classmemo/shared';

const roots: string[] = [];
const paper: ZhitiPaper = { key: 'source', title: '期中练习', subject: '数学', grade: '七年级', questions: [] };
const source = { id: 1, paper_id: 7, created_at: '2026-01-01T01:00:00Z', order: 2, text: '未校对的纯文本', image: '原题', analysis: '解释', difficulty: 5, question_type: '单选题', knowledge: ['方程'], answerImage: '答案', answerBlocks: [{type:'text', text:'$x=1$'}],
  content: { type: 'doc', content: [ { type: 'paragraph', content: [{ type: 'text', text: '求 ' }, {type:'mathInline',attrs:{latex:'x^2'}}] }, {type:'paragraph',content:[{type:'text',text:'A. 1  B. 2'}]}, {type:'figure',attrs:{src:'附图'}} ] } };
const save = vi.fn(async (v: string) => ({id: v}));
async function write(root: string, filename: string, value: unknown) { await writeFile(join(root,filename), JSON.stringify(value)); }
async function fixture(title = '期中练习', created = '2026-01-01') {
  const root = await mkdtemp(join(tmpdir(), 'classmemo-zhiti-'));
  roots.push(root);
  for (const dir of ['papers','questions','settings']) await mkdir(join(root,dir));
  await write(root, 'papers/7.json', { id: 7, created_at: created, title, subject:'数学', grade:'七年级', year:2026 });
  await write(root, 'questions/1.json', source);
  await write(root, 'questions/2.json', {...source, id: 2, order: 1});
  await writeFile(join(root, 'settings/1.json'), 'not JSON');
  return root;
}
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root,{force:true,recursive:true}))); });

it('reads actual per-question records in paper order, keeping formulas, choice metadata and private answer figures distinct', async () => {
  const library = await openZhitiLibrary(await fixture());
  expect(library.catalog.issues).toEqual([]);
  const [p] = library.catalog.papers;
  expect(p).toMatchObject({title:'期中练习',year:2026});
  expect(p.questions.map(q => q.number)).toEqual([2,1]);
  const q = await library.read(p.questions[0].key,save);
  expect(q).toMatchObject({stem:'求 $x^2$',options:['1','2'],type:'single',difficulty:'hard',explanation:'解释',answer:'$x=1$',subject:'数学',grade:'七年级',knowledgePoints:['方程'],attachmentIds:['原题','附图','答案'],figureAttachmentIds:['附图'],answerFigureAttachmentIds:['答案']});
  await expect(library.read('../settings', save)).rejects.toThrow('当前选择');
});

it('preserves scan-only originals and private reference answers, even when a figure has the same bytes as the answer', async () => {
  const q = await convertZhitiQuestion({ id:3, image:'扫描原题',answerImage:'扫描答案',answerBlocks:[{type:'image',bbox:[0,0,1,1]}] },paper,save);
  expect(q).toMatchObject({stem:'',answer:'',figureAttachmentIds:['扫描原题'],answerFigureAttachmentIds:['扫描答案']});
  const duplicate = await convertZhitiQuestion({...source,answerImage:'附图'},paper,save);
  expect(duplicate.figureAttachmentIds).not.toContain('附图');
  await expect(convertZhitiQuestion({text:'q',answerBlocks:[{type:'image'}]},paper,save)).rejects.toThrow('参考答案原图');
});

it('skips broken and foreign files, never opening settings or following source symlinks', async () => {
  const root = await fixture();
  await writeFile(join(root,'questions/3.json'), '{');
  await symlink(join(root,'settings/1.json'),join(root,'questions/4.json'));
  const lib = await openZhitiLibrary(root);
  expect(lib.catalog.issues).toEqual(['questions/3.json · JSON 文件不完整。']);
  expect(lib.catalog.papers[0].questions).toHaveLength(2);
});

it('keeps identity after relocation or local edits and separates two libraries that reuse numeric IDs', async () => {
  const sourceRoot = await fixture(), clonedRoot = await fixture('改名后'), separate = await fixture('其他学校','2026-03-01');
  await write(clonedRoot,'questions/1.json',{...source,text:'更新后的识别文字'});
  const readKey = async (root: string) => (await openZhitiLibrary(root)).catalog.papers[0].questions.find(q => q.number === 1)!.key;
  expect(await readKey(sourceRoot)).toBe(await readKey(clonedRoot));
  expect(await readKey(sourceRoot)).not.toBe(await readKey(separate));
});

it('falls back to the original image when a structured figure only stores geometry, and preserves display math', async () => {
  const q = await convertZhitiQuestion({...source,content:{type:'doc',content:[{type:'mathBlock',attrs:{latex:'\\frac{a}{b}'}},{type:'figure',attrs:{bbox:[0,0,.5,.5]}}]}}, paper,save);
  expect(q.stem).toBe('$$\\frac{a}{b}$$');
  expect(q.figureAttachmentIds).toEqual(['原题']);
});
