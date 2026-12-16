import { describe, expect, it, vi } from 'vitest';
import { installAssessmentTools } from './assessment-tools';
import type { Upstream } from './runtime';

function grading() {
  const paper = { id: 'paper', cids: ['a', 'b'] };
  const other = { id: 'other', cids: ['b'] };
  const main = document.createElement('main');
  const render = vi.fn((_main, options) => {
    if (options?.sec) { u.QM.pid = options.sec; u.QM.cid = 'b'; }
  });
  // The original selection handlers replace the current arrays, even when
  // the selected paper and class have not changed.
  const change = vi.fn(() => Object.assign(u.QM, { pid: 'other', cid: 'b', imgs: [], unk: [] }));
  const act: Upstream = {};
  for (const key of ['qm-pick','qm-add-cls-ok','qp-mark','hw-mark','qm-key-new','qp-new-key','qm-key-edit','qk-save']) {
    act[key] = change;
  }
  act['qm-clear'] = () => { u.QM.imgs = []; u.QM.unk = []; };
  const grade = vi.fn();
  act['qm-go'] = grade;
  const refresh = vi.fn();
  let finish!: (images: Upstream[]) => void;
  const u: Upstream = {
    QM: { pid: 'paper', cid: 'a', imgs: [], unk: [], run: null, reading: false },
    UI: {
      act, chg: {}, toast: vi.fn(), closePop: vi.fn(), pages: { qmark: {render} }, page: 'qmark',
      go: vi.fn((page: string) => { u.UI.page = page; u.UI.pages.qmark.render(main); }),
    },
    paperById: (id: string) => [paper, other].find(p => p.id === id),
    clsById: (id: string) => ({id}),
    curPaper: () => other,
    hwById: (id: string) => ({ paper: 'paper', cid: id }),
    qmRefreshPhoto: refresh,
    // Match the pinned upstream contract. qmAddFiles returns void. The PDF
    // callback clears reading, appends to the current array, then refreshes.
    qmAddFiles: () => {
      u.QM.reading = true;
      finish = images => {
        u.QM.reading = false;
        u.QM.imgs = u.QM.imgs.concat(images);
        u.qmRefreshPhoto();
      };
    },
  };
  const dispose = installAssessmentTools(u);
  const pick = (key: string, cid = 'b', pid = 'paper') => {
    const button = document.createElement('button');
    Object.assign(button.dataset, { c: cid, p: pid, id: cid });
    act[key](button);
  };
  return { u, act, grade, pick, paper, change, refresh, render, main, dispose, finish: (pages: Upstream[]) => finish(pages) };
}

describe('批改照片的试卷和班级归属', () => {
  it('读取 PDF 时拦住全部跨批入口，返回后可以继续添加、批改并主动清空照片', () => {
    const { u, pick, grade, finish, change, refresh } = grading();
    const original = { name: '原图', st: 'wait' };
    u.QM.imgs.push(original);
    u.qmAddFiles(['第一份.pdf']);
    for (const action of ['qm-pick','qm-add-cls-ok','qp-mark','hw-mark','qm-key-new','qp-new-key','qm-key-edit','qk-save','qm-clear','qm-go']) pick(action);
    expect(grade).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
    expect(u.QM).toMatchObject({ pid:'paper', cid:'a', imgs:[original], reading:true });
    const first = { name:'第 1 页', st:'wait' };
    finish([first]);
    expect(refresh).toHaveBeenCalledOnce();
    pick('qm-pick');
    pick('qm-pick', 'a', 'other');
    pick('qm-pick', 'a');
    expect(change).not.toHaveBeenCalled();
    expect(u.QM.imgs).toEqual([original, first]);
    u.qmAddFiles(['第二份.pdf']);
    finish([{ name:'第 2 页' }]);
    expect(u.QM.imgs).toHaveLength(3);
    pick('qm-go');
    expect(grade).toHaveBeenCalledOnce();
    pick('qm-clear');
    pick('qm-pick');
    expect(change).toHaveBeenCalledOnce();
    expect(u.QM.cid).toBe('b');
  });

  it('同一批次从作业和组卷页返回会保留待对应记录，直接链接也不会改班', () => {
    const { u, act, pick, main, render, change, paper } = grading();
    u.QM.unk = [{ manualPick:'student-a' }];
    u.UI.page = 'homework';
    pick('hw-mark');
    expect(u.UI.go).not.toHaveBeenCalled();
    pick('hw-mark', 'a');
    expect(u.UI.go).toHaveBeenCalledWith('qmark');
    u.UI.page = 'qpaper';
    u.curPaper = () => paper;
    pick('qp-mark');
    expect(u.UI.go).toHaveBeenCalledTimes(2);
    expect(u.QM.unk[0].manualPick).toBe('student-a');
    u.UI.pages.qmark.render(main, { sec:'other' });
    expect(render.mock.calls.at(-1)?.[1].sec).toBeUndefined();
    expect(u.QM).toMatchObject({ pid:'paper', cid:'a' });
    act['qm-key-new']();
    expect(change).not.toHaveBeenCalled();
  });

  it('异步回调即使遇到外部上下文变化，也在刷新照片前恢复原批次', () => {
    const { u, finish, refresh } = grading();
    u.qmAddFiles(['扫描.pdf']);
    Object.assign(u.QM, { pid:'other', cid:'b' });
    finish([{ name:'原班答卷' }]);
    expect(refresh).not.toHaveBeenCalled();
    expect(u.QM).toMatchObject({ pid:'paper', cid:'a', imgs:[{ name:'原班答卷' }] });
    expect(u.UI.go).toHaveBeenCalledWith('qmark');
  });

  it('原班级失效时不将照片显示到默认班，允许老师在读取完成后清理', () => {
    const { u, finish, paper, main, render } = grading();
    u.qmAddFiles(['答卷.pdf']);
    paper.cids = ['b'];
    u.UI.pages.qmark.render(main);
    main.querySelector('button')!.click();
    expect(render).not.toHaveBeenCalled();
    finish([{ name:'旧批次' }]);
    expect(u.QM.imgs).toHaveLength(1);
    main.querySelector('button')!.click();
    expect(u.QM.imgs).toHaveLength(0);
    expect(render).toHaveBeenCalledOnce();
  });

  it('运行中重复选同一班不会中止处理，卸载后恢复原处理函数', () => {
    const { u, pick, act, change, dispose, refresh, render } = grading();
    u.QM.run = { stop:false };
    pick('qm-pick','a');
    pick('qm-pick','b');
    expect(u.UI.go).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
    dispose();
    expect(act['qm-pick']).toBe(change);
    expect(u.UI.pages.qmark.render).toBe(render);
    expect(u.qmRefreshPhoto).toBe(refresh);
  });
});
