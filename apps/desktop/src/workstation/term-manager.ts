import { escapeMarkup } from './classroom-model';
import { prepareTerm, promote, termHistory, type NextTerm, type TermClass } from './term-model';
import { showTermHistory } from './term-history';
import type { WorkstationRepository } from './repository';
import type { SaveQueue, Upstream } from './runtime';
import './term-manager.css';

const esc = (value: unknown) => escapeMarkup(String(value ?? ''));
const action = (id: string, text: string, primary = false) =>
  '<button type="button" class="btn btn-' + (primary ? 'dark' : 'light') + ' btn-sm" data-term="' + id + '">' + text + '</button>';

export function mountTermManager(target: HTMLElement, u: Upstream, queue: SaveQueue, repository: WorkstationRepository) {
  const source = u.S;
  const classes: TermClass[] = source.classes;
  const history = termHistory(source);
  const settings = source.settings;
  const title = settings.term || '当前学期';
  const students = new Set(classes.flatMap(c => c.students.map(s => s.id))).size;
  const count = classes.length + ' 个班 · ' + students + ' 名学生';
  const root = document.createElement('div');
  root.className = 'cm-term-manager';
  target.replaceChildren(root);
  const button = (id: string) => root.querySelector<HTMLButtonElement>('[data-term="' + id + '"]')!;
  const input = (name: string) => root.querySelector<HTMLInputElement>('[name="' + name + '"]')!;
  const error = (message: string) => {
    const status = root.querySelector<HTMLElement>('[role=alert]')!;
    status.textContent = message;
    status.focus();
  };
  function overview() {
    root.innerHTML = '<section class="panel set-sec"><h2 class="panel-title">' + esc(title) + '</h2><p class="panel-sub">' +
      esc([settings.termStart && settings.termEnd && settings.termStart + ' 至 ' + settings.termEnd, settings.grade, count].filter(Boolean).join(' · ')) +
      '</p><p>仅归档可留存当前记录。开启新学期会先自动归档，再按新班名结转全部班级。</p>' +
      '<div class="cm-term-buttons">' + action('archive','仅归档当前学期') + action('start','开启新学期',true) + '</div></section>' +
      '<section class="panel set-sec"><h2 class="panel-title">历史学期</h2>' +
      (history.length ? history.map(a => '<details class="cm-term-archive"><summary>' + esc(a.term) +
        '<small>' + esc(new Date(a.createdAt).toLocaleString('zh-CN')) + (a.closed ? ' · 已结转' : ' · 仅归档') +
        '</small></summary><div></div></details>').join('') : '<p class="panel-sub">归档后，可按班级查阅名单、成绩、作业、课表和教学进度。</p>') +
      '</section>';
    root.querySelectorAll<HTMLDetailsElement>('.cm-term-archive').forEach((row, i) => {
      row.ontoggle = () => {
        const host = row.querySelector('div')!;
        if (row.open) showTermHistory(host, source, history[i]);
        else host.replaceChildren();
      };
    });
    button('start').onclick = () => edit();
    button('archive').onclick = () => preview();
  }

  function edit() {
    root.innerHTML = '<section class="panel set-sec"><h2 class="panel-title">开启新学期</h2>' +
      '<p class="panel-sub">当前学期为 ' + esc(title) + (settings.termEnd ? '，结束于 ' + esc(settings.termEnd) : '') + '。请按学校校历填写日期。</p>' +
      '<div class="cm-term-fields">' +
      '<label>新学期名称<input class="inp" name="term" maxlength="100" placeholder="如 2026—2027 学年 第二学期"></label>' +
      '<label>新年级<input class="inp" name="grade" maxlength="24" placeholder="选填" value="' + esc(settings.grade) + '"></label>' +
      '<label>开学日期<input class="inp" name="termStart" required type="date"></label>' +
      '<label>结束日期<input class="inp" name="termEnd" required type="date"></label></div>' +
      (classes.length ? '<div class="cm-term-buttons"><strong>班级结转</strong>' + action('promote','按原班名升一级') +
        '</div><p class="panel-sub">同年级换学期可沿用班名。自动升班只调整能识别的年级，请逐班核对。</p>' +
        classes.map((c,i) => '<label class="cm-term-class"><span>' + esc(c.name) + ' · ' + c.students.length + ' 人</span>' +
          '<input class="inp" aria-label="' + esc(c.name) + '的新班名" name="class-' + i + '" maxlength="20" value="' + esc(c.name) + '"></label>').join('') : '') +
      '<p role="alert" tabindex="-1"></p><div class="cm-term-buttons">' + action('cancel','取消') + action('review','预览结转',true) + '</div></section>';
    if (classes.length) button('promote').onclick = () => {
      input('grade').value = promote(settings.grade || '',settings.stage);
      classes.forEach((c,i) => { input('class-' + i).value = promote(c.name,settings.stage); });
      input('grade').dispatchEvent(new Event('input', { bubbles:true }));
    };
    button('cancel').onclick = overview;
    button('review').onclick = () => {
      try {
        preview({
          term: input('term').value.trim(), grade: input('grade').value.trim(), termStart: input('termStart').value,
          termEnd: input('termEnd').value, names: classes.map((_,i) => input('class-' + i).value.trim()),
        });
      } catch (e) { error((e as Error).message); }
    };
    input('term').focus();
  }

  function preview(next?: NextTerm) {
    let revision = queue.status.revision;
    const { state, archive, futureExams } = prepareTerm(source, next);
    // The workbench tracks drafts by connected inputs. Keep the form mounted
    // so a delayed change notification cannot replace a reviewed transition.
    const draft = next && root.querySelector('section');
    if (draft) {
      draft.hidden = true;
      draft.querySelector('[role=alert]')!.textContent = '';
    } else root.replaceChildren();
    root.insertAdjacentHTML('afterbegin', '<section class="panel set-sec"><h2 tabindex="-1" class="panel-title">' + (next ? '确认学期结转' : '确认学期归档') +
      '</h2><p>将归档「' + esc(archive.term) + '」的 ' + count + '、' + archive.examIds.length + ' 场考试、' +
      source.hw.length + ' 次作业、' + source.units.length + ' 个课题和 ' + Object.keys(source.tt).length + ' 格周课表。</p>' +
      (futureExams ? '<p>另有 ' + futureExams + ' 场考试安排在新学期开学当日或之后，将保留在成绩中，留待后续学期归档。</p>' : '') +
      (next ? '<p><strong>' + esc(next.term) + '</strong><br>' + esc([next.grade,next.termStart + ' 至 ' + next.termEnd].filter(Boolean).join(' · ')) +
        '</p><ul>' + classes.map((c,i) => '<li>' + esc(c.name) + ' → ' + esc(next.names[i]) + ' · ' + c.students.length + ' 人</li>').join('') +
        '</ul><p>保留学生档案、座位、历史成绩、批改、题库、备课和待办。</p>' +
        '<p>课表与调课、作业、教学进度、考勤、积分、值日、黑板留言和倒计时将从空白开始。确认后立即切换，历史学期仅供查阅。</p>'
        : '<p>将生成只读档案。当前学期和所有班级保持不变。</p>') +
      '<p role="alert" tabindex="-1"></p><div class="cm-term-buttons">' + action('cancel','取消') +
      (next ? action('back','返回修改') : '') + action('confirm',next ? '确认归档并开启新学期' : '确认归档',true) + '</div></section>');
    root.querySelector('h2')!.focus();
    if (draft) button('back').onclick = () => {
      root.firstElementChild!.remove();
      draft.hidden = false;
      input('term').focus();
    };
    button('cancel').onclick = overview;
    let saving = false;
    button('confirm').onclick = async () => {
      if (saving) return;
      saving = true;
      const page = root.closest<HTMLElement>('#app') || root;
      page.inert = true;
      const confirm = button('confirm');
      const label = confirm.textContent;
      confirm.textContent = '正在归档…';
      try {
        await queue.flush();
        if (!root.isConnected || u.S !== source || revision !== queue.status.revision || queue.status.dirty) {
          throw Error('资料有变化，请取消后重新预览。');
        }
        // Until the single SQLite transaction succeeds, keep both the live
        // classroom and the ordinary retry queue on the old term.
        await queue.saveSingle(state, () => repository.save(state, archive.id), () => {
          // A failed isolated write consumes one queue revision. No live
          // mutation occurred, so the same reviewed proposal is retryable.
          revision = queue.status.revision;
        });
      } catch (e) {
        const message = (e as Error).message;
        page.inert = false;
        confirm.textContent = label;
        error(/conflict|prerequisite/i.test(message) ? '资料已在其他位置修改。请重新载入后再归档。' :
          /exceeds|too large/i.test(message) ? '资料超过单次安全保存上限，本次未结转。' : '归档未完成。' + message);
        saving = false;
        return;
      }
      page.inert = false;
      Object.assign(source, state);
      u.reindex();
      if (next && u.Cls) { u.Cls.hw = null; u.Cls.attDate = null; }
      if (next && u.Hw) u.Hw.sel = null;
      u.UI.refreshSide();
      if (root.isConnected) u.renderSetBody();
      u.UI.toast(next ? '已归档并开启新学期' : '已保存学期档案');
    };
  }
  overview();
}
