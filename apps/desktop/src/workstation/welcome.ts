import { characterSubjects } from '@classmemo/shared';
import type { Upstream } from './runtime';
import './welcome.css';

type Stage = '小学' | '初中' | '高中';

export function classNames(input: string) {
  return input.split(/[、，,;；\n]+/).map(part => part.trim()).filter(Boolean);
}
export function classListError(names: string[]) {
  if (!names.length) return '请先填写一个班名。';
  if (names.length > 20) return '一次可建立 20 个班，请减少班名后继续。';
  if (names.some(name => name.length > 20)) return '每个班名最多 20 个字符，请缩短后继续。';
  if (new Set(names).size !== names.length) return '有相同的班名，请区分后再建立。';
  return '';
}
const chineseNumbers = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
const gradeNames: Record<Stage, string[]> = {
  小学: ['一年级', '二年级', '三年级', '四年级', '五年级', '六年级'],
  初中: ['七年级', '八年级', '九年级'],
  高中: ['高一', '高二', '高三'],
};
export function classGrade(name: string): { stage?: Stage; grade?: string } {
  const value = name.normalize('NFKC');
  const local = value.match(/(小|初|高)(?:中|学)?([一二三四五六]|[1-6](?!\d))/);
  if (local) {
    const stage = ({ 小: '小学', 初: '初中', 高: '高中' } as const)[local[1] as '小' | '初' | '高'];
    const ordinal = Number(local[2]) || chineseNumbers.indexOf(local[2]) + 1;
    return { stage, grade: gradeNames[stage][ordinal - 1] };
  }
  const numeric = value.match(/(?:^|[^0-9一二三四五六七八九十])(1[012]|[1-9]|十[一二]?|[一二三四五六七八九])(?:年级|年(?=[一二三四五六七八九0-9]+班)|(?=\([一二三四五六七八九十0-9]+\)班))/);
  if (numeric) {
    const glyph = numeric[1];
    const ordinal = Number(glyph) || chineseNumbers.indexOf(glyph) + 1;
    const stage = ordinal > 9 ? '高中' : ordinal > 6 ? '初中' : '小学';
    return { stage, grade: gradeNames[stage][ordinal - (stage === '高中' ? 10 : stage === '初中' ? 7 : 1)] };
  }
  if (/高中/.test(value)) return { stage: '高中' };
  if (/初中/.test(value)) return { stage: '初中' };
  if (/小学/.test(value)) return { stage: '小学' };
  return {};
}

function renderWelcome(u: Upstream) {
  const root = document.createElement('main');
  root.id = 'welcome';
  root.className = 'welcome cm-welcome';
  root.setAttribute('aria-labelledby', 'wTitle');
  root.innerHTML = `
    <div class="welcome-in">
      <header class="cm-w-header">
        ${u.brandMark()}<h1 id="wTitle">ClassMemo</h1>
      </header>
      <section class="cm-w-card" aria-label="首次设置">
        <header class="cm-w-card-head">
          <h2>设置教师工作台</h2>
          <div class="cm-w-modes" role="group" aria-label="开始方式">
            <button type="button" data-act="w-mode" data-m="blank" aria-pressed="true">我的班级</button>
            <button type="button" data-act="w-mode" data-m="demo" aria-pressed="false">体验示例</button>
          </div>
        </header>
        <div class="cm-w-body">
          <div id="wBlank" class="cm-w-class">
            <div class="field">
              <label for="wClass">任教班级</label>
              <textarea class="inp" id="wClass" rows="2" placeholder="例如：七年级（1）班、七年级（2）班" aria-describedby="wClassHint wClassError"></textarea>
              <small id="wClassHint">多个班名可换行或用顿号分隔，学生名单稍后导入。</small>
              <small id="wClassError" role="status" hidden></small>
            </div>
            <div class="cm-w-stage">
              <div class="field">
                <label for="wStage">学段</label>
                <select class="sel" id="wStage"><option>小学</option><option selected>初中</option><option>高中</option></select>
              </div>
              <small id="wStageNote" role="status"></small>
              <button type="button" class="cm-w-link" id="wFollow" hidden>按班名识别</button>
            </div>
            <div class="cm-w-role">
              <label class="chk"><input id="wHr" type="checkbox" checked>我担任班主任</label>
              <div class="field" id="wHomeroomField" hidden>
                <label for="wHomeroom">班主任班级</label>
                <select class="sel" id="wHomeroom"></select>
              </div>
            </div>
            <details class="cm-w-disclosure">
              <summary>调整课桌布局</summary>
              <div class="row2"><div class="field"><div class="seg light" id="wPer">
                ${u.DESK_PER.map(([value, label]: [number, string]) => '<button type="button" data-act="w-per" data-v="' + value + '">' + label + '</button>').join('')}
              </div></div></div>
            </details>
          </div>
          <div id="wDemo" hidden class="cm-w-demo">
            <h3>示例班级</h3>
            <p>使用 3 个班的示例学生、课表和作业体验工作台。</p>
            <p>之后可从侧栏选择「开始录入我的班级」。</p>
          </div>
          <div class="cm-w-teacher">
            <div class="field">
              <label for="wName">教师称呼 <span class="cm-w-optional">选填</span></label>
              <input class="inp" id="wName" autocomplete="off" maxlength="40" placeholder="例如：林老师">
            </div>
            <div class="field">
              <label for="wSub">任教学科 <span class="cm-w-optional">选填</span></label>
              <input class="inp" id="wSub" list="wSubjects" autocomplete="off" maxlength="40" placeholder="选择或输入学科">
              <datalist id="wSubjects">${characterSubjects.map(subject => '<option>' + subject + '</option>').join('')}</datalist>
            </div>
            <details class="cm-w-disclosure cm-w-character">
              <summary>课堂形象</summary>
              <div class="cm-w-avatars" role="group" aria-label="课堂形象">
                ${['F', 'M'].map(value => `<button type="button" data-act="w-g" data-g="${value}" aria-pressed="${value === u.Welcome.g}">
                  ${u.ART.teacherAvatar({ gender:value }, 44, false)}<span>${value === 'F' ? '女老师' : '男老师'}</span>
                </button>`).join('')}
              </div>
            </details>
          </div>
        </div>
        <footer class="cm-w-footer">
          <button type="button" data-act="w-go" class="btn btn-dark">建立班级并进入</button>
          <button type="button" class="cm-w-link" id="wRestore">恢复 JSON 备份</button>
          <input type="file" id="wBackup" accept=".json,application/json" data-chg="restore" hidden>
        </footer>
      </section>
    </div>`;
  const find = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const classes = find<HTMLTextAreaElement>('#wClass');
  const stage = find<HTMLSelectElement>('#wStage');
  const follow = find<HTMLButtonElement>('#wFollow');
  const note = find('#wStageNote');
  const homeroom = find<HTMLSelectElement>('#wHomeroom');
  const role = find<HTMLInputElement>('#wHr');
  const go = find<HTMLButtonElement>('[data-act="w-go"]');
  const error = find('#wClassError');
  let manualStage = false;
  let tried = false;
  let submitting = false;
  let lastStage: Stage = '初中';

  const subject = find<HTMLInputElement>('#wSub');
  function previewTeacher() {
    for (const button of root.querySelectorAll<HTMLButtonElement>('.cm-w-avatars [data-g]')) {
      const artwork = document.createElement('template');
      artwork.innerHTML = u.ART.teacherAvatar({ gender: button.dataset.g, subject: subject.value.trim(), characterId: '' }, 44, false);
      button.querySelector('svg')?.replaceWith(artwork.content);
    }
  }
  subject.addEventListener('input', previewTeacher);
  previewTeacher();

  function refreshClassFields() {
    const names = classNames(classes.value);
    const recognized = names.map(classGrade);
    const stages = [...new Set(recognized.map(item => item.stage).filter((item): item is Stage => !!item))];
    if (!manualStage) stage.value = stages.length === 1 ? stages[0] : lastStage;
    const grade = recognized[0]?.grade;
    const commonGrade = grade && recognized.every(item => item.stage === stage.value && item.grade === grade) ? grade : '';
    root.dataset.grade = commonGrade;
    note.textContent = stages.length > 1 ? '跨学段任教时可选择主要学段。'
      : stages.length === 1 && !manualStage ? '已按班名识别' + (commonGrade ? ' · ' + commonGrade : '') : '';
    follow.hidden = !manualStage || stages.length !== 1;
    const selected = homeroom.value;
    homeroom.replaceChildren(...[...new Set(names)].slice(0, 20).map(name => new Option(name, name)));
    if (names.includes(selected)) homeroom.value = selected;
    find('#wHomeroomField').hidden = !role.checked || names.length < 2;
    const reason = classListError(names);
    error.textContent = tried || names.length ? reason : '';
    error.hidden = !error.textContent;
    classes.setAttribute('aria-invalid', String(!!error.textContent));
  }
  function mode(value: 'demo' | 'blank') {
    u.Welcome.mode = value;
    for (const button of root.querySelectorAll<HTMLElement>('[data-m]')) {
      button.setAttribute('aria-pressed', String(button.dataset.m === value));
    }
    find('#wBlank').hidden = value !== 'blank';
    find('#wDemo').hidden = value !== 'demo';
    go.textContent = value === 'demo' ? '进入示例工作台' : '建立班级并进入';
  }
  root.addEventListener('click', event => {
    const button = (event.target as Element).closest('button');
    if (!button) return;
    if (button === go) {
      if (submitting) { event.stopPropagation(); return; }
      if (u.Welcome.mode === 'blank' && classListError(classNames(classes.value))) {
        event.stopPropagation();
        tried = true;
        refreshClassFields();
        classes.focus();
        return;
      }
      submitting = true;
      go.disabled = true;
      return; // The existing creation handler saves the workspace and opens the classroom.
    }
    if (button.dataset.act === 'w-mode') {
      event.stopPropagation();
      mode(button.dataset.m === 'demo' ? 'demo' : 'blank');
    } else if (button.dataset.act === 'w-g') {
      event.stopPropagation();
      u.Welcome.g = button.dataset.g;
      for (const item of root.querySelectorAll<HTMLElement>('[data-g]')) {
        item.setAttribute('aria-pressed', String(item === button));
      }
    } else if (button === follow) {
      manualStage = false;
      lastStage = '初中';
      refreshClassFields();
      stage.focus();
    } else if (button.id === 'wRestore') {
      find<HTMLInputElement>('#wBackup').click();
    }
  });
  stage.addEventListener('change', () => {
    manualStage = true;
    lastStage = stage.value as Stage;
    refreshClassFields();
  });
  role.addEventListener('change', refreshClassFields);
  classes.addEventListener('input', refreshClassFields);
  mode('blank');
  document.body.append(root);
  root.tabIndex = -1;
  root.focus({ preventScroll: true });
  return root;
}

function restoreDialogFocus(page: HTMLElement) {
  const host = document.getElementById('modalHost');
  if (!host) return;
  const observer = new MutationObserver(() => {
    if (!page.isConnected) { observer.disconnect(); return; }
    const modal = host.querySelector<HTMLElement>('.modal');
    if (!modal) {
      if (page.inert) {
        page.inert = false;
        page.querySelector<HTMLButtonElement>('#wRestore')?.focus();
      }
      return;
    }
    const heading = modal.querySelector('.modal-title');
    if (page.inert || heading?.textContent !== '从备份恢复') return;
    heading.id = 'wRestoreTitle';
    modal.setAttribute('aria-labelledby', heading.id);
    page.inert = true;
    modal.querySelector<HTMLButtonElement>('.modal-foot [data-act="modal-close"]')?.focus();
    modal.addEventListener('keydown', event => {
      if (event.key !== 'Tab') return;
      const buttons = modal.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
      const first = buttons[0], last = buttons[buttons.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    });
  });
  observer.observe(host, { childList: true });
  observer.observe(document.body, { childList: true });
}

export function installWelcome(u: Upstream) {
  const original = u.showWelcome;
  if (!original || !u.Welcome || !u.ART) return () => {};
  let current: HTMLElement | undefined;
  u.showWelcome = () => {
    current?.remove();
    current = renderWelcome(u);
    restoreDialogFocus(current);
  };
  return () => { current?.remove(); u.showWelcome = original; };
}
