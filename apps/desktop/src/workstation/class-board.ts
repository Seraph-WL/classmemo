import { boardCountdown, boardFrames, boardScenes, boardThemes, publicClassBoard, type BoardFacts,
  type BoardScene, type BoardTheme, type DesktopBridge } from '@classmemo/shared';
import { errorMessage } from '../api';
import { teacherPeriods } from './teacher-agenda';
import type { Upstream } from './runtime';
import './board-frames.css';
import './class-board.css';

type BoardClass = { id: string; name: string };
type Student = { id: string; name: string };

export function classBoardFacts(u: Upstream, cls: BoardClass, date: string): BoardFacts {
  const members: Student[] = u.studentsOf(cls.id);
  const ids = new Set(members.map(s => s.id));
  const thisMonth = (row: Upstream) => row.date?.slice(0,7) === date.slice(0,7) && row.date <= date;
  const records = (u.S.records as Upstream[]).filter(r => thisMonth(r) && (!r.cid || r.cid === cls.id) && ids.has(r.sid));
  const praise = records.filter(r => r.type === '表扬');
  const praised = new Set(praise.map(r => r.sid));
  const exam = u.latestExam(cls.id);
  const line = exam && u.thrLine(u.exFull(exam), 'good');
  let assessed = 0;
  const honorees = members.flatMap(s => {
    const score = exam ? u.stuTotal(exam, s.id) : null;
    if (score != null) assessed++;
    const excellent = score != null && line > 0 && score >= line && exam.parts.every((p: Upstream) => Number.isFinite(exam.scores[s.id]?.[p.name]));
    return praised.has(s.id) || excellent ? [{name:s.name, ...(excellent ? { score } : {})}] : [];
  });
  // Assignment and exam titles are not an additional permission to name a child.
  const names = members.map(s => s.name.replace(/\s/g, '')).filter(name => name.length > 1);
  const title = (value: string) => {
    const normalized = value.replace(/[\s\u200b-\u200f]/g, '');
    return names.some(name => normalized.includes(name)) ? '已隐藏' : value;
  };
  const homework: Upstream[] = u.hwOf(cls.id);
  const monthly = homework.filter(thisMonth);
  const totals = monthly.map(h => u.hwCount(h));
  return {
    className: cls.name, date, students: members.length, honorees, exam: title(exam?.name || ''), assessed,
    homeworkCount: monthly.length, checked: totals.reduce((n, h) => n + h.checked, 0), submitted: totals.reduce((n, h) => n + h.sub, 0),
    periods: teacherPeriods(u, date).filter(p => p.classId === cls.id && !p.cancelled).map(p => p.start + '　' + u.ownName() + ' · ' + p.period),
    assignments: homework.filter(h => h.date === date || h.due === date).map(h => (h.due === date ? '交 · ' : '') + title(h.title || '')),
    duty: u.isHr(cls.id) ? u.dutyOn(cls.id, date).map((s: Student) => s.name) : [],
    observations: records.length, praise: praise.length, reached: praised.size,
  };
}

function suggestedTime(u: Upstream, cls: BoardClass, date: string) {
  const now = new Date();
  const end = teacherPeriods(u, date).find(p => p.classId === cls.id && !p.cancelled && new Date(date + 'T' + p.end) > now)?.end;
  if (end) return date + 'T' + end;
  const next = new Date(now.getTime() + 30 * 60000);
  return u.todayStr(next) + 'T' + [next.getHours(), next.getMinutes()].map(n => String(n).padStart(2,'0')).join(':');
}

export function openClassBoard(u: Upstream, bridge: DesktopBridge, cls: BoardClass) {
  const facts = classBoardFacts(u, cls, u.todayStr());
  u.UI.modal({
    title: '班级大屏', cls: 'cm-modal cm-class-board', wide: true,
    body: '<div class="cm-wall-setup"><div class="cm-wall-options">' +
      '<label class="cm-field">画面风格<select name="wall-theme" class="inp">' + Object.entries(boardThemes).map(([id, label]) =>
        '<option value="' + id + '">' + label + '</option>').join('') + '</select></label>' +
      '<fieldset><legend>轮播内容</legend>' + Object.entries(boardScenes).map(([id, label]) =>
        '<label class="chk"><input type="checkbox" name="scene" value="' + id + '" checked>' + label + '</label>').join('') + '</fieldset>' +
      '<label class="cm-field" data-clock-option>倒计时结束时间<input class="inp" name="deadline" type="datetime-local"></label>' +
      '<label class="chk" data-score-option><input type="checkbox" name="hide-score" checked>只表扬名字、隐藏个人分数</label>' +
      (facts.duty.length ? '<label class="chk" data-duty-option><input type="checkbox" name="duty">公开今日值日姓名</label>' : '') +
      '</div><div class="cm-wall-proof"><div data-board-preview></div>' +
      '<div class="cm-wall-pages"><button class="btn btn-sm btn-light" data-prev>上一页</button><span role="status"></span>' +
      '<button class="btn btn-sm btn-light" data-next>下一页</button></div>' +
      '<p class="cm-hint" data-privacy></p><p class="cm-hint">导出的网页可直接在教室电脑离线打开。每 10 秒换页，双击画面切换全屏。</p></div></div>',
    foot: '<button class="btn btn-light" data-act="modal-close">取消</button><button class="btn btn-dark" data-export-board>导出离线网页</button>',
    mount(host: HTMLElement) {
      const input = (name: string) => host.querySelector<HTMLInputElement>('[name="' + name + '"]')!;
      const preview = host.querySelector<HTMLElement>('[data-board-preview]')!;
      const status = host.querySelector<HTMLElement>('.cm-wall-pages [role=status]')!;
      const privacy = host.querySelector<HTMLElement>('[data-privacy]')!;
      const prev = host.querySelector<HTMLButtonElement>('[data-prev]')!;
      const next = host.querySelector<HTMLButtonElement>('[data-next]')!;
      const save = host.querySelector<HTMLButtonElement>('[data-export-board]')!;
      input('deadline').value = suggestedTime(u, cls, facts.date);
      let index = 0, busy = false;
      const data = () => publicClassBoard(facts, {
        theme: input('wall-theme').value as BoardTheme,
        scenes: [...host.querySelectorAll<HTMLInputElement>('[name=scene]:checked')].map(n => n.value as BoardScene),
        hideScores: input('hide-score').checked, showDuty: !!input('duty')?.checked,
        deadline: input('deadline').value ? new Date(input('deadline').value).getTime() : 0,
      });
      const tick = () => {
        const time = preview.querySelector<HTMLElement>('[data-deadline]');
        if (time) time.textContent = boardCountdown(Number(time.dataset.deadline), Date.now());
      };
      function render() {
        const board = data();
        host.querySelector<HTMLElement>('[data-clock-option]')!.hidden = !board.day;
        host.querySelector<HTMLElement>('[data-score-option]')!.hidden = !board.honors;
        const duty = host.querySelector<HTMLElement>('[data-duty-option]');
        if (duty) duty.hidden = !board.day;
        const scored = !!board.honors?.some(h => h.score != null);
        privacy.classList.toggle('has-scores', scored);
        privacy.textContent = scored ? '本次会公开优秀学生的姓名和分数，请核对展示范围。' :
          '不含个人分数和观察原文。' + (board.honors?.length || board.day?.duty.length ? '含学生姓名，请仅在本班展示。' : '');
        if (!board.honors && !board.day && !board.families && !board.month) {
          status.textContent = '请选择轮播内容';
          preview.textContent = '勾选左侧主题即可预览';
          save.disabled = prev.disabled = next.disabled = true;
          return;
        }
        const frames = boardFrames(board);
        index = (index + frames.length) % frames.length;
        preview.innerHTML = frames[index].html;
        status.textContent = boardScenes[frames[index].scene] + '　' + (index + 1) + ' / ' + frames.length;
        prev.disabled = next.disabled = frames.length < 2;
        save.disabled = busy;
        tick();
      }
      const interval = setInterval(() => { if (preview.isConnected) tick(); else clearInterval(interval); }, 500);
      prev.onclick = () => { index--; render(); };
      next.onclick = () => { index++; render(); };
      host.querySelector<HTMLElement>('.cm-wall-options')!.onchange = e => {
        const target = e.target as HTMLInputElement;
        if (target.name === 'scene') index = 0;
        if (target.name === 'hide-score') index = 0;
        if (['duty','deadline'].includes(target.name)) index = boardFrames(data()).findIndex(f => f.scene === 'day');
        render();
      };
      save.onclick = async () => {
        if (busy || !bridge.exportBoard) return;
        busy = true;
        save.disabled = true;
        try {
          const result = await bridge.exportBoard(data());
          if (!result.cancelled) u.UI.toast('已导出离线班级大屏');
        } catch (error) { u.UI.toast(errorMessage(error)); }
        finally { busy = false; if (save.isConnected) render(); }
      };
      render();
    },
  });
}
