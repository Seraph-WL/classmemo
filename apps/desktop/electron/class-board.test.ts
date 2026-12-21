import { describe, expect, it } from 'vitest';
import { boardCountdown, boardFrames, publicClassBoard, type BoardFacts, type BoardOptions } from '@classmemo/shared';
import { greetingCardData } from '../src/workstation/greeting-card';
import { offlineBoardHtml, publicFileName } from './class-board-file';

const facts: BoardFacts = {
  className: '初二（3）班', date: '2026-12-18', students: 46, honorees: [{name:'小雨',score:94.7368}, {name:'星星'}],
  exam:'期末', assessed:45, homeworkCount:3, submitted:122, checked:130, periods:['08:00 语文'], assignments:['默写《春》'],
  duty:['小明'], observations:30, praise:19, reached:13,
};
const options: BoardOptions = {theme:'chalk', deadline:123456789, showDuty:false, hideScores:true, scenes:['honors','families','day','month']};

describe('离线班级大屏', () => {
  it('只投影所选主题，隐藏分数和未授权姓名，主进程重新投影受污染的输入', () => {
    const value = publicClassBoard(facts, options);
    expect(value.honors).toEqual([{name:'小雨'}, {name:'星星'}]);
    expect(value.day?.duty).toEqual([]);
    const polluted = {...value, honors:facts.honorees, secret:'sk-secret', teacherNotes:'秘密记录'};
    const html = offlineBoardHtml(polluted);
    expect(html).not.toMatch(/94\.7|小明|sk-secret|秘密记录|https?:\/\/|<(?:link|iframe|img)|src=/i);
    expect(html).toContain('94%');
    const filtered = publicClassBoard(facts, {...options, scenes:['month']});
    expect(JSON.stringify(filtered)).not.toMatch(/小雨|星星|小明|春|期末|94\.7/);
    expect(boardFrames(filtered)).toHaveLength(1);
  });
  it('只在老师主动公开后展示分数和值日生，正常拆页，班级名称不能注入标签', () => {
    const value = publicClassBoard({...facts,className:'<b>测试</b>',honorees:Array(35).fill(facts.honorees[0])},
      {...options, hideScores:false, showDuty:true});
    expect(boardFrames(value)).toHaveLength(6);
    const html = offlineBoardHtml(value);
    expect(html).toContain('小明');
    expect(html).toContain('94.74 分');
    expect(html).toContain('&lt;b&gt;测试&lt;/b&gt;');
    expect(html).not.toContain('<b>测试</b>');
  });
  it('不带链接、服务密钥或脚本标签，计时使用绝对时刻', () => {
    const html = offlineBoardHtml(publicClassBoard({...facts, exam:'sk-KeySecret', assignments:['https://example.com','<script>泄漏</script>']}, options));
    expect(html).not.toMatch(/KeySecret|example\.com|<script>泄漏/);
    expect(boardCountdown(3601900,0)).toBe('01:00:02');
    expect(boardCountdown(3601900,3601901)).toBe('时间到');
    expect(publicFileName('甲/A:B')).toBe('甲_A_B');
  });
  it('班务与标题不会借自由文本暴露分数、拆分的密钥或链接，保留题号和时长', () => {
    const value = publicClassBoard({
      ...facts, className:'初三得分：９３', exam:'小明 87.5 分',
      assignments:['练习 3 · 限时 15 分钟','s\u200bk-PrivateKey','90.5分','hTTps:/\n/private.test'],
      honorees:[{name:'林同学（96分）',score:96}],
    }, options);
    const wire = JSON.stringify(value);
    expect(wire).toContain('练习 3 · 限时 15 分钟');
    expect(wire).not.toMatch(/９３|87\.5|90\.5|96分|PrivateKey|private\.test/);
    const dirty = {...value, families:{...value.families!, exam:'学生分数 78.25'}, day:{...value.day!, periods:[' 92分 '] }};
    expect(offlineBoardHtml(dirty)).not.toMatch(/78\.25|92分/);
  });
  it('寄语卡逐人投影，只有本人分数，不取全班平均、排名、家庭备注', () => {
    const person = {name:'小林',className:'四班',note:'班委',rank:7};
    const exam = {name:'月考',date:facts.date,subject:'数学',rows:[{name:'小雨',total:94.73}],accessKey:'123456'};
    const slip = {total:'已录合计 55 / 100',scores:[{name:'基础',text:'55',full:60,avg:44.42},{name:'提升',text:'缺考',full:40}]};
    const card = greetingCardData(exam,person,slip,'继续加油！');
    expect(card.scores).toEqual([{label:'基础', score:'55 / 60'}, {label:'提升',score:'缺考 / 40'}]);
    expect(JSON.stringify(card)).not.toMatch(/44\.42|小雨|班委|94\.73|123456|rank/);
    expect(card.message).toBe('继续加油！');
  });
});
