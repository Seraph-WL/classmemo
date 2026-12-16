import { describe, expect, it, vi } from 'vitest';
import type { DesktopBridge } from '@classmemo/shared';
import { installAssessmentExports } from './assessment-export';
import type { Upstream } from './runtime';

function fixture() {
  const main = document.createElement('main');
  main.innerHTML = '<div class="an-page"><div class="page-head"><button data-act="ai-tpl"></button></div></div>';
  const rows = [100, 80, 75, 60, 55, 54, 0].map((total, index) => ({
    sid: 'sid-' + index, total, rank: index + 1, subs: { '题型<1>': total / 2, '题型2': total / 2 as number | null },
  }));
  const parts = [{ name: '题型<1>', full: 50, n: 7, avg: 30.3, rate: .606 }, { name: '题型2', full: 50, n: 7, avg: 30.3, rate: .606 }];
  const data = { full: 100, avg: 60.57, pass: 4 / 7, good: 2 / 7, n: 7, rows, parts };
  const exams = [
    { id: 'multi', name: '期末 <script>', cids: ['one', 'two'], date: '2025-04-05' },
    { id: 'last', name: '补测', cids: ['one'], date: '2025-04-06' },
    { id: 'empty', name: '待录入', cids: ['one'], date: '2025-04-07' },
  ];
  const dialog = document.createElement('div');
  const modal = vi.fn(({ body, foot, mount }) => {
    dialog.innerHTML = body + foot;
    mount(dialog);
  });
  const u: Upstream = {
    An: { scope: 'own', exam: '', cid: 'one' },
    UI: { toast: vi.fn(), modal },
    anList: () => exams, anHas: (_: string, exam: Upstream) => exam.id !== 'empty',
    anStat: vi.fn(() => data), ownName: () => '语文',
    thrLine: (full: number, key: string) => full * (key === 'good' ? .8 : .6),
    clsById: (id: string) => ({ id, name: id === 'one' ? '一班' : '二班' }), hrCls: () => ({ id: 'two', name: '二班' }),
    examById: (id: string) => exams.find(ex => ex.id === id),
    studentsOf: () => rows.map(({ sid }) => ({ ...u.stuById(sid), id: sid })),
    hrMulti: (exam: Upstream) => exam.id === 'multi',
    stuById: (id: string) => ({ name: id === 'sid-0' ? '同学甲' : '同学乙', no: id.slice(-1) }),
    stuNm: (student: Upstream) => student.name, stuClsName: () => '一班',
  };
  const printDocument = vi.fn<DesktopBridge['printDocument']>().mockResolvedValue({ cancelled: false });
  const bridge = { printDocument } as unknown as DesktopBridge;
  const install = () => installAssessmentExports(u, bridge, main);
  const click = (kind: string) => main.querySelector<HTMLButtonElement>('[data-assessment-export="' + kind + '"]')!.click();
  const last = () => printDocument.mock.calls.at(-1)![0];
  return { u, main, dialog, data, install, click, last, printDocument };
}

describe('成绩分析导出', () => {
  it('复用当前班的统计，包含下界且排除达线者，输出不带姓名、学号和排名', () => {
    const { u, install, click, last, main } = fixture();
    install();
    install();
    expect(main.querySelectorAll('[data-assessment-export]')).toHaveLength(2);
    click('brief');
    const pdf = last();
    expect(pdf.format).toBe('pdf');
    expect(pdf.title).toContain('补测-一班 · 语文');
    expect(pdf.html).toContain('及格临界 1 人');
    expect(pdf.html).toContain('优秀临界 1 人');
    expect(pdf.html).toContain('width:60.6%');
    expect(pdf.html).not.toMatch(/同学[甲乙]|sid-|排名/);
    u.An.exam = 'multi';
    u.An.cid = '';
    install();
    click('brief');
    expect(last().html).toContain('2 个班合计');
    expect(last().html).toContain('期末 &lt;script&gt;');
    expect(last().html).not.toContain('<script>');
    u.An.exam = 'empty';
    install();
    expect(main.querySelector('[data-assessment-export]')).toBeNull();
  });

  it('班主任总览优先显示最近的多科考试，缺录时标明统计口径', () => {
    const { u, install, click, last, data } = fixture();
    u.An.scope = 'hr';
    u.anStat = () => ({
      ...data, table: [{ sid: 'sid-0', total: 0, subs: { 数学: 0, 英语: null } }], n: 1,
      subs: [{ name: '数学', full: 50, n: 1, avg: 0, rate: 0 }, { name: '英语', full: 50, n: 0 }],
    });
    install();
    click('brief');
    const pdf = last();
    expect(pdf.title).toContain('期末 <script>-二班 · 全科');
    expect(pdf.html).toContain('1 人有缺考或未录分项');
    expect(pdf.html).toContain('各科得分率');
    expect(pdf.html).not.toContain('undefined');
  });

  it('预选第一位并切换学生后导出，同名学生按本人 ID 匹配，打印、PDF 和预览都只含这位学生', async () => {
    const { install, click, dialog, last, printDocument, u, data } = fixture();
    data.rows[2].subs['题型2'] = null;
    install();
    click('feedback');
    const select = dialog.querySelector('select')!;
    const pdf = dialog.querySelector<HTMLButtonElement>('[data-feedback="pdf"]')!;
    expect(pdf.disabled).toBe(false);
    expect(dialog.querySelector('textarea')!.value).toContain('同学甲　总分 100 / 100');
    select.value = 'sid-2';
    select.dispatchEvent(new Event('change'));
    expect(dialog.querySelector('textarea')!.value).toContain('同学乙　已录合计 75 / 100');
    expect(dialog.querySelector('textarea')!.value).toContain('缺考');
    printDocument.mockResolvedValueOnce({ cancelled: true });
    pdf.click();
    await vi.waitFor(() => expect(pdf.disabled).toBe(false));
    expect(last().html).toContain('同学乙');
    expect(last().html).toContain('75 / 100');
    expect(last().html).not.toMatch(/同学甲|sid-|排名|平均分/);
    expect(u.UI.toast).not.toHaveBeenCalled();
    select.value = 'sid-6';
    select.dispatchEvent(new Event('change'));
    dialog.querySelector<HTMLButtonElement>('[data-feedback="print"]')!.click();
    expect(last().format).toBe('print');
    expect(last().html).toContain('总分 0 / 100');
    expect(last().html).not.toContain('75 / 100');
  });

  it('按拼音和学号筛选，空搜索结果不会留下上一位的预览或导出入口', () => {
    const { install, click, dialog } = fixture();
    install();
    click('feedback');
    const search = dialog.querySelector('input')!;
    const preview = dialog.querySelector('textarea')!;
    const prev = dialog.querySelector<HTMLButtonElement>('[data-step="-1"]')!;
    const next = dialog.querySelector<HTMLButtonElement>('[data-step="1"]')!;
    expect(prev.disabled).toBe(true);
    next.click();
    expect(preview.value).toContain('同学乙　总分 80');
    prev.click();
    expect(preview.value).toContain('同学甲');
    for (const term of ['txj', 'tongxuejia', '0']) {
      search.value = term;
      search.dispatchEvent(new Event('input'));
      expect(preview.value).toContain('同学甲');
      expect(next.disabled).toBe(true);
    }
    search.value = '404';
    search.dispatchEvent(new Event('input'));
    expect(preview.value).toBe('');
    expect(dialog.querySelectorAll('[data-feedback]:enabled')).toHaveLength(0);
  });

  it('在多班汇总中只导出所选学生所在班的完整名册，区分零分、缺考和未录入', () => {
    const { u, install, click, dialog, last } = fixture();
    u.An.cid = '';
    u.An.exam = 'multi';
    u.studentsOf = (cid: string) => cid === 'one'
      ? [{ id: 'sid-0', name: '甲同学', no: '100' }]
      : [{ id: 'sid-6', name: '乙同学', no: '101' }, { id: 'absent', name: '丙同学', no: '102' }, { id: 'empty', name: '丁同学', no: '103' }];
    u.examById = () => ({ scores: { absent: { '题型<1>': null, '题型2': null } } });
    install();
    click('feedback');
    const search = dialog.querySelector('input')!;
    search.value = '101';
    search.dispatchEvent(new Event('input'));
    dialog.querySelector<HTMLButtonElement>('[data-feedback="batch"]')!.click();
    const html = last().html;
    expect(html).not.toMatch(/甲同学|sid-|排名|平均分/);
    expect(last().title).toContain('二班');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const pages = Array.from(doc.querySelectorAll('.class-slips > .slip'), el => el.textContent);
    expect(pages).toHaveLength(3);
    expect(pages[0]).toContain('乙同学总分 0');
    expect(pages[1]).toContain('丙同学缺考');
    expect(pages[2]).toContain('丁同学暂无成绩');
  });
});
