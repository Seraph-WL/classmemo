import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { mountTermManager } from './term-manager';
import type { WorkstationRepository } from './repository';
import { SaveQueue, type Upstream } from './runtime';

afterEach(() => { document.body.replaceChildren(); });

function setup() {
  const root = document.createElement('div');
  document.body.append(root);
  const queue = new SaveQueue(vi.fn(),vi.fn());
  const save = vi.fn(async () => {});
  const u: Upstream = {
    S:{
      settings:{term:'第一学期', grade:'初一',stage:'初中',termStart:'2026-09-01',termEnd:'2027-01-20'},
      classes:[{id:'c1',name:'初一（2）班',students:[{id:'student',name:'<王同学>'}]}],
      tt:{}, units:[{id:'u',name:'认识实数',hours:2}],prog:{c1:{u:'2026-12-22'}},
      hw:[{id:'h',cid:'c1',title:'<图形与测量>',date:'2026-12-12',st:{student:'good'}}],
      exams:[{id:'e',name:'期中',scores:{student:{数学:0}},cids:['c1']}],
    },
    UI:{refreshSide:vi.fn(), toast:vi.fn()},reindex:vi.fn(),
    renderSetBody:() => mountTermManager(root,u,queue,{save} as unknown as WorkstationRepository),
  };
  u.renderSetBody();
  return { u, queue, save };
}
function click(name:string) { fireEvent.click(screen.getByRole('button',{name})); }
function fill(label:string,value:string) { fireEvent.input(screen.getByLabelText(label),{target:{value}}); }

it('only switches after confirmation and successful persistence, with a retryable preview', async () => {
  const { u,queue,save } = setup();
  click('开启新学期');
  fill('新学期名称','新学期');
  fill('开学日期','2027-09-01');
  fill('结束日期','2028-01-15');
  click('按原班名升一级');
  click('预览结转');
  expect(screen.getByText(/初一（2）班 → 初二（2）班/)).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
  click('返回修改');
  expect((screen.getByLabelText('新年级') as HTMLInputElement).value).toBe('初二');
  click('预览结转');
  save.mockRejectedValueOnce(new Error('磁盘空间不足'));
  click('确认归档并开启新学期');
  await screen.findByText(/磁盘空间不足/);
  expect(queue.status.dirty).toBe(false);
  expect(u.S.classes[0].name).toBe('初一（2）班');
  expect(u.S.termArchives).toBeUndefined();
  click('确认归档并开启新学期');
  await waitFor(() => expect(u.S.settings.term).toBe('新学期'));
  expect(u.S.hw).toEqual([]);
  expect(u.S.prog).toEqual({});
  expect(u.S.classes[0].name).toBe('初二（2）班');
  expect(u.reindex).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText('第一学期'));
  await screen.findByText('<王同学> · 数学 0');
  expect(screen.getByText('认识实数 · 2 课时 · 2026-12-22')).toBeTruthy();
  expect(screen.getByText(/<图形与测量>/)).toBeTruthy();
  expect(screen.getByText('<王同学> · 优秀')).toBeTruthy();
  expect(save).toHaveBeenCalledTimes(2);
});

it('supports cancelling a preview and taking a snapshot without closing the current term', async () => {
  const {u,save} = setup();
  click('仅归档当前学期');
  click('取消');
  expect(save).not.toHaveBeenCalled();
  click('仅归档当前学期');
  click('确认归档');
  await waitFor(() => expect(u.S.termArchives).toBeTruthy());
  expect(u.S.settings.term).toBe('第一学期');
  expect(u.S.hw).toHaveLength(1);
});

it('uses the archived class roster for attendance and shows unscoped marks once, under the homeroom', async () => {
  const {u} = setup();
  u.S.classes.push({ id:'c2', name:'初一（3）班', students:[...u.S.classes[0].students] });
  u.S.settings.hr = 'c2';
  u.S.settings.countdown = {label:'期末考', date:'2027-01-12'};
  u.S.attendance = {'2026-12-01':{student:'late'}};
  u.S.attendanceByClass = {'2026-12-02':{c1:{student:'present'},c2:{student:'leave'}}};
  u.renderSetBody();
  click('仅归档当前学期');
  click('确认归档');
  await waitFor(() => expect(u.S.termArchives).toBeTruthy());
  u.S.settings.hr = 'c1';
  u.S.classes[1].name = '新班名';
  fireEvent.click(screen.getByText('第一学期', { selector: 'summary' }));
  await screen.findByText('初一 · 2026-09-01 至 2027-01-20 · 期末考 2027-01-12');
  expect(screen.getByText('2026-12-02 · <王同学> 出勤')).toBeTruthy();
  expect(screen.queryByText(/迟到/)).toBeNull();
  click('初一（3）班');
  expect(screen.getByText('2026-12-01 · <王同学> 迟到')).toBeTruthy();
  expect(screen.getByText('2026-12-02 · <王同学> 请假')).toBeTruthy();
  expect(screen.queryByText(/出勤/)).toBeNull();
});
