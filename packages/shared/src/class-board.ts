export const boardScenes = { honors: '荣誉表彰', families: '家长会汇报', day: '今日班务', month: '班主任月报' };
export const boardThemes = { chalk: '松青黑板', ink: '水墨信笺', night: '星夜蓝' };
export type BoardScene = keyof typeof boardScenes;
export type BoardTheme = keyof typeof boardThemes;
type Honoree = { name: string; score?: number };
export type BoardOptions = { theme: BoardTheme; hideScores: boolean; showDuty: boolean; deadline: number; scenes: BoardScene[] };
export type BoardFacts = {
  className: string; date: string; students: number; honorees: Honoree[];
  exam: string; assessed: number; homeworkCount: number; submitted: number; checked: number;
  periods: string[]; assignments: string[]; duty: string[]; observations: number; praise: number; reached: number;
};
// This object is the entire file-export IPC payload. Never serialize the workspace, raw
// student rows, credentials, private observations or even the unselected pages.
export type PublicBoard = {
  className: string; date: string; theme: BoardTheme; hideScores: boolean;
  honors?: Honoree[];
  families?: Pick<BoardFacts, 'exam' | 'assessed' | 'submitted' | 'checked' | 'students'>;
  day?: { periods: string[]; assignments: string[]; duty: string[]; deadline: number };
  month?: Pick<BoardFacts, 'homeworkCount' | 'observations' | 'praise' | 'reached'>;
};
export type GreetingPng = { name: string; png: string };

function cleanLabel(text: unknown) {
  return typeof text === 'string'
    ? text.replace(/[\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').trim()
    : '已隐藏';
}
export function publicLabel(text: unknown, size = 40) {
  const label = cleanLabel(text);
  const probe = label.normalize('NFKC');
  if (/(?:[a-z][\w+.-]*:)?\/\/|www\.|(?:api[\s_-]*key|bearer|access[_-]?token|authorization|sk[-_]|AIza|AKIA|ghp_)|[A-Za-z0-9_=-]{24,}/i.test(probe)) return '已隐藏';
  return Array.from(label).slice(0, size).join('');
}

// Free-form titles can contain a pasted result even when the score column is omitted.
// Only the explicit honor roll score field may opt into disclosing a mark.
function boardLabel(text: string, size = 40) {
  const probe = cleanLabel(text).normalize('NFKC');
  if (/\d\s*分(?!钟|组|析|米|贝|之|类|解|式|段|步|割|配)|(?:成绩|得分|分数|总分|考了|考到)\s*[:=]?\s*\d/.test(probe)) return '已隐藏';
  return publicLabel(text, size);
}
export function publicClassBoard(f: BoardFacts, o: BoardOptions): PublicBoard {
  const { students, assessed, submitted, checked, observations, homeworkCount, praise, reached } = f;
  const board: PublicBoard = { className: boardLabel(f.className, 24), date: f.date, theme: o.theme, hideScores: o.hideScores !== false };
  if (o.scenes.includes('honors')) board.honors = f.honorees.map(person => ({
    name: boardLabel(person.name, 16),
    ...(!board.hideScores && Number.isFinite(person.score) ? { score: person.score } : {}),
  }));
  if (o.scenes.includes('families')) board.families = { exam: boardLabel(f.exam, 32), assessed, students, submitted, checked };
  if (o.scenes.includes('day')) board.day = {
    periods: f.periods.map(s => boardLabel(s)), assignments: f.assignments.map(s => boardLabel(s)),
    duty: o.showDuty ? f.duty.map(s => boardLabel(s, 16)) : [], deadline: o.deadline,
  };
  if (o.scenes.includes('month')) board.month = { homeworkCount, observations, praise, reached };
  return board;
}

function esc(value: string, size?: number) {
  return boardLabel(value, size).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}
function count(n: number) {
  if (!Number.isSafeInteger(n) || n < 0) throw Error('班级统计数字无效。');
  return n;
}
function chunks<T>(rows: T[], size: number): T[][] {
  if (!Array.isArray(rows) || rows.length > 1000) throw Error('请减少单次展示的内容。');
  return Array.from({length: Math.max(1, Math.ceil(rows.length / size))}, (_, i) => rows.slice(i * size, (i + 1) * size));
}
function stats(rows: [string, string | number][]) {
  return '<div class="wall-stats">' + rows.map(([label, value]) =>
    '<div><b>' + (typeof value === 'number' ? count(value) : value) + '</b><small>' + label + '</small></div>').join('') + '</div>';
}
type Frame = { scene: BoardScene; html: string };

export function boardFrames(b: PublicBoard): Frame[] {
  if (!b || !Object.hasOwn(boardThemes, b.theme) || !/^\d{4}-\d\d-\d\d$/.test(b.date)) throw Error('大屏主题或日期无效。');
  const frames: Frame[] = [];
  const frame = (scene: BoardScene, title: string, body: string, caption: string) => {
    frames.push({ scene, html: '<div class="cm-wall wall-' + esc(b.theme) + '"><div class="wall-page">' +
      '<div class="wall-meta"><span>' + esc(b.className, 24) + '　/　' + boardScenes[scene] + '</span><time>' + esc(b.date) + '</time></div>' +
      '<div class="wall-content"><div class="wall-title">' + title + '</div>' + body + '</div>' +
      '<div class="wall-note">' + caption + '</div></div></div>' });
  };
  if (b.honors) for (const group of chunks(b.honors, 16)) {
    const names = group.map(p => {
      // Only an explicit opt-out may render scores. No auxiliary JSON or hidden DOM.
      const score = b.hideScores === false && typeof p.score === 'number' && Number.isFinite(p.score)
        ? '<small>' + Number(p.score.toFixed(2)) + ' 分</small>' : '';
      return '<span>' + esc(p.name, 16) + score + '</span>';
    });
    frame('honors', '把掌声送给你们', names.length ? '<div class="wall-names">' + names.join('') + '</div>'
      : '<p>每一次勇敢尝试，都值得掌声。</p>', '本月课堂表扬及最近一次测评表现优秀的同学　·　按学号排列');
  }
  const family = b.families;
  if (family) {
    const rate = count(family.checked) ? Math.round(100 * count(family.submitted) / family.checked) + '%' : '—';
    frame('families', '一起看见成长', stats([['班级人数', family.students], ['最近测评已录分', family.assessed], ['本月作业提交率', rate]]),
      (family.exam ? esc(family.exam, 32) + '　·　' : '') + '提交率按已检查人次计算，未检查不计入');
  }
  if (b.day) {
    const d = b.day;
    const columns = [
      ['本班课程', chunks(d.periods, 4)], ['今日作业', chunks(d.assignments, 4)], ['今日值日', chunks(d.duty, 8)],
    ] as const;
    for (let i = 0; i < Math.max(...columns.map(([, rows]) => rows.length)); i++) {
      const body = columns.map(([title, pages]) => {
        const lines = pages[i] || [];
        const value = title === '今日值日' ? lines.map(s => esc(s, 16)).join('　') : lines.map(s => '<span>' + esc(s) + '</span>').join('');
        return '<div><b>' + title + '</b><div>' + (value || (i ? '—' : title === '今日值日' ? '请查看班级值日表' : '暂无安排')) + '</div></div>';
      }).join('');
      frame('day', '今日班务', '<div class="wall-day">' + body + '</div>',
        d.deadline ? '倒计时　<time data-deadline="' + count(d.deadline) + '"></time>' : '愿我们度过充实的一天');
    }
  }
  if (b.month) {
    const m = b.month;
    frame('month', Number(b.date.slice(5, 7)) + ' 月的班级足迹', stats([
      ['布置作业 / 次', m.homeworkCount], ['成长记录 / 条', m.observations], ['收到表扬 / 人', m.reached], ['课堂表扬 / 次', m.praise],
    ]), '从月初到今天　·　每一点进步都值得被看见');
  }
  if (!frames.length) throw Error('请至少选择一个展示主题。');
  return frames;
}

export function boardCountdown(deadline: number, now: number) {
  const seconds = Math.ceil((deadline - now) / 1000);
  if (seconds <= 0) return '时间到';
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
}
