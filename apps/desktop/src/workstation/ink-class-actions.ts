import { localEnglishVoice } from './read-aloud-player';
import { englishSentences, mountReadingLaunch } from './read-aloud-material';
import { cornerDesk, cornerTabs, mountCornerReader, readingCorner } from './reading-corner';
import { englishReadings } from './readings/shelf';
import { listeningControls, mountListening } from './listening-corner';
import { chalkboardTextLimits as limits } from '@classmemo/shared';
import type { Upstream } from './runtime';
import { classroomHonors, periodStart, type Point } from './ink-honors';
import { escapeMarkup, preferences } from './classroom-model';
import { action, button } from './classroom-dialogs';
import './ink-class-actions.css';

export interface InkBoard {
  left: string;
  right: string;
  screen: string;
  open: boolean;
}

const clip = (value: unknown, length: number) => typeof value === 'string' ? Array.from(value).slice(0, length).join('') : '';

export function readInkBoard(c: unknown): InkBoard {
  const value = c && typeof c === 'object' && 'cmChalkboard' in c ? c.cmChalkboard : null;
  const board = value && typeof value === 'object' ? value as Partial<InkBoard> : {};
  return { left: clip(board.left, limits.left), right: clip(board.right, limits.right),
    screen: clip(board.screen, limits.screen), open: board.open === true };
}

function editBoard(u: Upstream, field: 'left' | 'right' | 'screen' = 'left') {
  const cls = u.curCls();
  if (!cls) return;
  const { id } = cls, initial = readInkBoard(cls);
  u.UI.modal({ title: '课堂板书', cls: 'cm-modal cm-ink-dialog', noFocus: true, foot: false,
    body: '<form class="cm-ink-editor"><p class="cm-ink-class"></p>' +
      '<label class="cm-field">左扇板书<input class="inp" name="left" placeholder="本节课的主题"></label>' +
      '<label class="cm-field">右扇板书<input class="inp" name="right" placeholder="要点或解题步骤"></label>' +
      '<label class="cm-field">智慧屏例题<textarea class="ta" name="screen" rows="3" placeholder="写下要和全班讨论的问题"></textarea></label>' +
      '<p class="cm-hint">保存的板书会同步到课堂展示窗口。三栏留空可恢复每日内容。</p>' +
      '<div class="cm-buttons"><button class="btn btn-light" type="button" data-act="modal-close">取消</button>' +
      '<button class="btn btn-dark" type="submit">保存板书</button></div></form>',
    mount(host: HTMLElement) {
      host.querySelector('.cm-ink-class')!.textContent = cls.name;
      const form = host.querySelector('form')!;
      const left = form.elements.namedItem('left') as HTMLInputElement;
      const right = form.elements.namedItem('right') as HTMLInputElement;
      const screen = form.elements.namedItem('screen') as HTMLTextAreaElement;
      left.value = initial.left;
      right.value = initial.right;
      screen.value = initial.screen;
      for (const field of [left, right, screen]) {
        const max = limits[field.name as keyof typeof limits];
        const validate = () => field.setCustomValidity(Array.from(field.value).length <= max ? '' : '请将内容缩短至 ' + max + ' 个字以内。');
        field.addEventListener('input', validate);
      }
      form.onsubmit = event => {
        event.preventDefault();
        const current = u.curCls();
        if (current?.id !== id) {
          u.UI.closeModal();
          u.UI.toast('班级已切换，请重新打开板书。');
          return;
        }
        if (!form.reportValidity()) return;
        current.cmChalkboard = { left: clip(left.value.trim(), limits.left), right: clip(right.value.trim(), limits.right),
          screen: clip(screen.value.trim(), limits.screen), open: readInkBoard(current).open };
        u.save(true);
        u.drawScene();
        u.UI.closeModal();
        const opener = document.querySelector<SVGElement>('#stage [data-sact="cm-board-edit"]') ??
          document.querySelector<HTMLButtonElement>('[data-act="cm-classroom"]');
        opener?.focus({ preventScroll: true });
      };
    },
  });
  document.querySelector<HTMLElement>('#modalHost .cm-ink-editor [name="' + field + '"]')?.focus({ preventScroll: true });
}

const dialogues = [
  { name: '借文具', words: 'ruler 尺子　pencil 铅笔　eraser 橡皮', task: '一人向同桌借尺子，一人递出尺子。再用 pencil 替换 ruler，交换角色。',
    lines: [['Could I borrow your ruler?', '我能借一下你的尺子吗？'], ['Of course. Here you are.', '当然可以，给你。']] },
  { name: '挑绘本', words: 'cover 封面　page 书页　ocean 海洋', task: '面前有海洋、太阳和小鸟三本绘本。轮流当小读者和图书管理员，说出自己的选择。',
    lines: [['Which book would you like?', '你想读哪本书？'], ['The one about the sea, please.', '我想读那本关于海洋的书。']] },
  { name: '看地球仪', words: 'globe 地球仪　ocean 海洋　land 陆地', task: '一人指向地球仪上的蓝色区域提问，另一人回答。然后找一片陆地，用 land 再说一次。',
    lines: [['What can you see on the globe?', '你在地球仪上看到了什么？'], ['I can see the ocean.', '我看到了海洋。']] },
  { name: '说天气', words: 'sunny 晴朗的　cloudy 多云的　rainy 下雨的', task: '看一眼窗外，轮流描述今天的天气。试着用 sunny、cloudy 或 rainy 替换回答里的天气词。',
    lines: [["What's the weather like today?", '今天天气怎么样？'], ["It's cloudy today.", '今天是阴天。']] },
  { name: '交流阅读感受', words: 'character 人物　choice 选择　because 因为',
    task: '两人选读过的同一本书。一人问最难忘的是谁，另一人用 because 说明理由，再交换。',
    lines: [['Which character stayed with you?', '哪个人物让你印象最深？'], ['The youngest sister, because she spoke up for her friend.', '小妹妹，因为她站出来替朋友说话。']] },
  { name: '讨论班级提案', words: 'suggest 建议　agree 同意　reason 理由',
    task: '为班级阅读角提一项改进。一人提出建议，另一人追问理由，再一起修改提案。',
    lines: [['What would you change about our reading corner?', '你想怎样改进我们的阅读角？'], ['I would add book reviews so we could share our favourites.', '我想加上书评，这样大家就能分享自己喜欢的书了。']] },
];

function englishCorner(u: Upstream) {
  const cls = u.curCls();
  if (!cls) return;
  let utterance: SpeechSynthesisUtterance | undefined;
  function stop() {
    if (!utterance) return;
    utterance = undefined;
    window.speechSynthesis.cancel();
  }
  let listening: ReturnType<typeof mountListening> | undefined;
  let closeReader: (() => void) | undefined;
  let savePassage: (() => void) | undefined;
  const opener = document.activeElement;
  u.UI.modal({ title: '英语角', cls: 'cm-modal cm-ink-dialog cm-corner-reader cm-english-room', noFocus: true, wide:true, foot: false,
    // The passage saves on blur or close. Dialogue and audio selections are browsing controls.
    hasUnsavedChanges: () => false,
    onClose() {
      savePassage?.();
      stop(); listening?.close(); closeReader?.();
      if (opener instanceof HTMLElement || opener instanceof SVGElement) opener.focus({preventScroll:true});
    },
    body: cornerTabs(['情景对话', '英语阅读', '课文听读'], '英语角活动') +
      '<section class="cm-english-pane" data-conversation><div class="cm-conversation-topic"><p class="cm-ink-class"></p><label class="cm-field">选一个情境<select class="inp" data-dialogue>' +
      dialogues.map((lesson, i) => '<option value="' + i + '">' + lesson.name + '</option>').join('') +
      '</select></label><p class="cm-english-task"></p><details class="cm-english-words"><summary>主题词卡</summary><p></p></details></div><div class="cm-conversation-card"><article class="cm-ink-card" aria-live="polite">' +
      '<small></small><p lang="en"></p><p class="cm-ink-translation"></p></article>' +
      '<div class="cm-buttons">' + button('read-aloud', '打开领读窗口', true) + button('speak', '听发音') + button('flip', '翻到回应') + button('next', '换一组') +
      '</div><p class="cm-ink-audio-status" role="status"></p></div></section>' +
      '<details data-custom-reading class="cm-english-words"><summary>用自己的英文领读</summary>' +
      '<label class="cm-field">领读正文<textarea class="ta" rows="3" maxlength="12000" placeholder="粘贴英文短文或每行一句的词句"></textarea></label>' +
      '<div class="cm-buttons">' + button('custom-reading', '打开领读窗口', true) + '</div><p role="status"></p></details>' +
      '<section class="cm-english-pane" data-listening hidden>' + listeningControls + '</section>' + cornerDesk,
    mount(host: HTMLElement) {
      const conversation = host.querySelector<HTMLElement>('[data-conversation]')!;
      const listeningPane = host.querySelector<HTMLElement>('[data-listening]')!;
      host.querySelector('.cm-ink-class')!.textContent = cls.name + ' · ClassMemo 原创情景对话';
      const card = conversation.querySelector('article')!, status = conversation.querySelector<HTMLElement>('[role="status"]')!;
      const play = action(host, 'speak'), flip = action(host, 'flip');
      const picker = host.querySelector<HTMLSelectElement>('[data-dialogue]')!;
      let index = 0, side = 0;
      function render() {
        stop();
        play.textContent = '听发音';
        status.textContent = '';
        const lesson = dialogues[index];
        host.querySelector('.cm-english-words p')!.textContent = lesson.words;
        picker.selectedIndex = index;
        host.querySelector('.cm-english-task')!.textContent = '同伴练习 · ' + lesson.task;
        const [english, translation] = lesson.lines[side];
        card.querySelector('small')!.textContent = (side ? 'B · 回应' : 'A · 提问') + ' · ' + (index + 1) + ' / ' + dialogues.length;
        card.querySelector('[lang="en"]')!.textContent = english;
        card.querySelector('.cm-ink-translation')!.textContent = translation;
        flip.textContent = side ? '翻回提问' : '翻到回应';
      }
      const custom = host.querySelector<HTMLDetailsElement>('[data-custom-reading]')!;
      const draft = custom.querySelector('textarea')!;
      draft.value = typeof cls.cmEnglishPassage === 'string' ? cls.cmEnglishPassage : '';
      let saved = draft.value;
      const launch = action(host, 'custom-reading');
      const remember = () => {
        if (saved === draft.value) return;
        const current = u.curCls();
        if (current?.id !== cls.id) return;
        current.cmEnglishPassage = draft.value;
        saved = draft.value;
        u.save();
      };
      savePassage = remember;
      draft.oninput = () => {
        launch.disabled = !draft.value.trim();
        const save = custom.querySelector<HTMLButtonElement>('[data-reading-export]');
        if (save) save.disabled = launch.disabled;
      };
      draft.onchange = remember;
      launch.disabled = !draft.value.trim();
      mountReadingLaunch(launch, custom.querySelector('[role="status"]')!, cls.name,
        () => ({ title:'自选英文领读', sentences: englishSentences([draft.value]) }), () => { stop(); remember(); });
      mountReadingLaunch(action(host, 'read-aloud'), status, cls.name, () => ({
        title: dialogues[index].name, sentences: dialogues[index].lines.map(pair => pair[0]),
      }), stop);
      picker.onchange = () => { index = picker.selectedIndex; side = 0; render(); };
      flip.onclick = () => { side = 1 - side; render(); };
      action(host, 'next').onclick = () => { index = (index + 1) % dialogues.length; side = 0; render(); };
      play.onclick = () => {
        if (utterance) { stop(); play.textContent = '听发音'; return; }
        const synth = window.speechSynthesis;
        if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') {
          status.textContent = '当前设备未提供语音朗读。'; return;
        }
        const voices = synth.getVoices(), voice = localEnglishVoice(voices);
        if (voices.length && !voice) { status.textContent = '请在系统语音设置中添加英语语音。'; return; }
        const phrase = new SpeechSynthesisUtterance(dialogues[index].lines[side][0]);
        if (voice) phrase.voice = voice;
        phrase.lang = voice?.lang || 'en-US';
        phrase.rate = .9;
        const finish = (failed: boolean) => {
          if (utterance !== phrase) return;
          utterance = undefined;
          play.textContent = '听发音';
          status.textContent = failed ? '朗读未能播放，请检查系统英语语音。' : '';
        };
        phrase.onend = () => finish(false);
        phrase.onerror = () => finish(true);
        utterance = phrase;
        play.textContent = '停止朗读';
        status.textContent = '';
        try { synth.speak(phrase); } catch { finish(true); }
      };
      closeReader = mountCornerReader(host, u, cls, 'english', { '英语阅读':englishReadings }, name => {
        conversation.hidden = custom.hidden = name !== '情景对话';
        listeningPane.hidden = name !== '课文听读';
        render();
        if (!listeningPane.hidden) listening ??= mountListening(listeningPane);
        else listening?.stop();
      });
      picker.focus({ preventScroll: true });
    },
  });
}

const boardSelector = '#stage :is([data-sact="cm-board-toggle"],[data-sact="cm-board-toggle-right"])';

function showHonors(u: Upstream, period: 'week' | 'month') {
  const cls = u.curCls();
  if (!cls) return;
  const now = new Date(), from = periodStart(period,now);
  const points: Point[] = u.S.points ?? [];
  const list = classroomHonors(cls,points,now)[period];
  const byStudent = new Map<string,Point[]>();
  for (const p of points) {
    if (p.cid !== cls.id || !Number.isFinite(p.d) || !(p.t >= from && p.t <= now.getTime())) continue;
    const records = byStudent.get(p.sid);
    if (records) records.push(p); else byStudent.set(p.sid,[p]);
  }
  const date = new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
  const rows = list.map((item,index) => {
    const entries = (byStudent.get(item.sid) ?? []).sort((a,b)=>b.t-a.t).map(p =>
      '<div class="cm-point-entry"><time>'+date.format(p.t)+'</time><span>'+escapeMarkup(p.r || '课堂点评')+'</span><b>'+(p.d>0 ? '+' : '')+p.d+'</b></div>').join('');
    return '<li><details><summary><span>'+ (index+1) +'</span>　<b>'+escapeMarkup(item.name)+'</b><strong>+'+item.pts+
      '</strong></summary>'+entries+'</details></li>';
  }).join('');
  u.UI.modal({title: period === 'week' ? '本周之星' : '本月之星', cls: 'cm-modal cm-ink-dialog', foot: '<button type="button" class="btn btn-light" data-act="cm-dismiss-modal">完成</button>',
    body: '<p class="cm-hint">'+escapeMarkup(cls.name)+' · '+ (period === 'week' ? '本周一' : '本月一日') +'至今的课堂点评净积分</p>' +
      (rows ? '<ol class="cm-honors-list">'+rows+'</ol>' : '<p>本期还没有正积分记录。</p>')});
}

export function installInkClassActions(u: Upstream, timerBoard?: () => { boardOpen: boolean } | undefined): () => void {
  const boardIsOpen = () => timerBoard?.()?.boardOpen ?? readInkBoard(u.curCls()).open;
  const controller = new AbortController();
  const events = { capture: true, signal: controller.signal };
  function commitOpen(open: boolean) {
    const cls = u.curCls();
    if (!cls) return;
    const before = readInkBoard(cls);
    if (boardIsOpen() !== open) {
      const temporary = timerBoard?.();
      if (temporary) temporary.boardOpen = open;
      else { cls.cmChalkboard = { ...before, open }; u.save(true); }
      window.dispatchEvent(new Event('cm-board-change'));
    }
    for (const el of document.querySelectorAll<SVGElement>(boardSelector)) {
      (el.closest<SVGElement>('.cm-ink-board') ?? el).style.setProperty('--cm-board-progress', open ? '1' : '0');
      el.closest('.cm-ink-board')?.querySelector('.cm-fixed-panels')?.toggleAttribute('inert', open);
      const hint = el.querySelector('title');
      if (hint) hint.textContent = open ? '合上黑板' : '拉开黑板';
      el.setAttribute('aria-pressed', String(open));
      el.setAttribute('aria-label', open ? '合上黑板' : '拉开黑板');
    }
  }
  const actions: Record<string, () => void> = {
    'cm-board-toggle': () => commitOpen(!boardIsOpen()),
    'cm-board-toggle-right': () => commitOpen(!boardIsOpen()),
    'cm-write-left': () => editBoard(u,'left'),
    'cm-write-right': () => editBoard(u,'right'),
    'cm-honors-week': () => showHonors(u,'week'),
    'cm-honors-month': () => showHonors(u,'month'),
    'cm-wall-roster': () => {
      const cls = u.curCls();
      if (!cls) return;
      const birthday = u.isHr(cls.id);
      if (birthday && !preferences(u).birthdays) return;
      const list: {name:string;date:string}[] = birthday ? u.monthBirthdays(cls) : u.riseStars(cls);
      const now = new Date();
      const todayLabel = (now.getMonth() + 1) + '月' + now.getDate() + '日';
      const students: { id?: string; name?: string }[] = Array.isArray(cls.students) ? cls.students : [];
      const rows = list.map(item => {
        const stu = birthday ? students.find(s => s.name === item.name && s.id) : undefined;
        if (!stu) return '<li><b>' + escapeMarkup(item.name) + '</b><strong>' + escapeMarkup(item.date) + '</strong></li>';
        const isToday = item.date === todayLabel;
        return '<li><b>' + escapeMarkup(item.name) + (isToday ? ' <span class="cm-birthday-today">今天</span>' : '') + '</b>' +
          '<span class="cm-honors-actions"><strong>' + escapeMarkup(item.date) + '</strong>' +
          '<button type="button" class="btn btn-xs btn-light" data-act="ai-tpl" data-tpl="birthday" data-sid="' + escapeMarkup(stu.id!) + '">祝福</button></span></li>';
      }).join('');
      u.UI.modal({title:birthday ? '本月寿星' : '进步之星',cls:'cm-modal cm-ink-dialog',
        foot:'<button type="button" class="btn btn-light" data-act="cm-dismiss-modal">完成</button>',
        body:'<p class="cm-hint">'+escapeMarkup(cls.name)+'</p>' +
          (rows ? '<ul class="cm-honors-list">' + rows + '</ul>' : '<p class="cm-empty">' + (birthday ? '本月暂无过生日的同学。' : '暂无进步记录。') + '</p>')});
    },
    'cm-board-progress': () => u.UI.go('progress'),
    'cm-board-homework': () => u.UI.go('homework', {sec:u.curCls()?.id}),
    'cm-board-reminders': () => {
      const cls = u.curCls();
      if (!cls || !u.isHr(cls.id)) return;
      const notes: string[] = (u.hrBoardData(cls).reminders ?? []).filter((n: string) => n && n.trim());
      u.UI.modal({title:'班级事项',cls:'cm-modal cm-ink-dialog',
        foot:'<button type="button" class="btn btn-light" data-act="go" data-page="settings" data-sec="homeroom">编辑事项</button>' +
          '<button type="button" class="btn btn-light" data-act="go" data-page="homework">查看作业</button>' +
          '<button type="button" class="btn btn-dark" data-act="cm-dismiss-modal">完成</button>',
        body:'<p class="cm-hint">'+escapeMarkup(cls.name)+' · 留言与作业提醒</p>' +
          (notes.length ? '<ul class="cm-board-notes">' + notes.map(note => '<li>' + escapeMarkup(note) + '</li>').join('') + '</ul>' : '<p class="cm-empty">暂无班级事项，可点左下角「编辑事项」补充。</p>')});
    },
    'cm-board-edit': () => editBoard(u),
    'cm-room-book': () => readingCorner(u),
    'cm-room-english': () => englishCorner(u),
  };
  Object.assign(u.UI.act, actions);
  const controlOf = (target: EventTarget | null) => target instanceof Element ? target.closest<SVGElement>('#stage [data-sact]') : null;
  function activate(event: Event) {
    const el = controlOf(event.target), key = el?.getAttribute('data-sact');
    if (!el || !key) return;
    const shortcut = key === 'duty-open' || key === 'ctt-open' || key === 'cm-todos';
    if (!Object.hasOwn(actions, key) && !shortcut) return;
    event.preventDefault();
    event.stopPropagation();
    u.UI.act[key]?.(el, event);
  }
  document.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) activate(e);
  }, events);
  // Physical taps use the upstream stage's pointerup dispatcher. Assistive clicks have no pointer sequence.
  document.addEventListener('click', e => { if (e.detail === 0) activate(e); }, events);

  let drag: { el: SVGElement; id: number; classId: string; open: boolean; startX: number; direction: number; travel: number; startProgress: number; progress: number; moved: boolean } | undefined;
  function release() {
    const d = drag;
    drag = undefined;
    if (!d) return;
    d.el.removeAttribute('data-dragging');
    if (d.el.hasPointerCapture?.(d.id)) d.el.releasePointerCapture(d.id);
    d.el.style.setProperty('--cm-board-progress', d.open ? '1' : '0');
  }
  document.addEventListener('pointerdown', e => {
    const handle = controlOf(e.target);
    if (!handle?.matches(boardSelector) || e.button !== 0) return;
    const el = handle.closest<SVGElement>('.cm-ink-board') ?? handle;
    e.stopPropagation();
    if (drag || e.isPrimary === false) return;
    const cls = u.curCls();
    if (!cls) return;
    const rect = el.getBoundingClientRect(), offset = e.clientX - rect.left - rect.width / 2;
    const open = boardIsOpen();
    const panel = el.querySelector('.cm-panel-right');
    const travel = parseFloat(el.style.getPropertyValue('--cm-board-travel'));
    const transform = panel && getComputedStyle(panel).transform;
    const startProgress = travel > 0 && transform && transform !== 'none'
      ? Math.max(0, Math.min(1, new DOMMatrixReadOnly(transform).m41 / travel)) : Number(open);
    drag = { el, id: e.pointerId, classId: cls.id, open, startX: e.clientX,
      direction: Math.abs(offset) <= 6 ? 0 : Math.sign(offset), travel: Math.max(1, rect.width / 4), startProgress, progress: startProgress, moved: false };
    el.setAttribute('data-dragging', '');
    el.style.setProperty('--cm-board-progress', String(startProgress));
    el.setPointerCapture?.(e.pointerId);
    handle.focus({ preventScroll: true });
  }, events);
  function track(e: PointerEvent) {
    const d = drag;
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.startX;
    if (!d.moved && Math.abs(dx) < 4) return;
    d.moved = true;
    if (!d.direction) d.direction = Math.sign(dx) * (d.open ? -1 : 1);
    d.progress = Math.max(0, Math.min(1, d.startProgress + dx * d.direction / d.travel));
    d.el.style.setProperty('--cm-board-progress', String(d.progress));
  }
  document.addEventListener('pointermove', e => {
    if (drag?.id !== e.pointerId) return;
    e.stopPropagation();
    track(e);
  }, events);
  document.addEventListener('pointerup', e => {
    const d = drag;
    if (!d || d.id !== e.pointerId) return;
    e.stopPropagation();
    track(e);
    release();
    if (d.el.isConnected && d.classId === u.curCls()?.id) commitOpen(d.moved ? d.progress >= .5 : !d.open);
  }, events);
  for (const type of ['pointercancel', 'lostpointercapture'] as const) {
    document.addEventListener(type, e => {
      if (drag?.id !== e.pointerId) return;
      e.stopPropagation();
      release();
    }, events);
  }
  window.addEventListener('blur', release, { signal: controller.signal });
  return () => {
    controller.abort();
    release();
    if (document.querySelector('#modalHost .cm-ink-dialog')) u.UI.closeModal();
    for (const key of Object.keys(actions)) delete u.UI.act[key];
  };
}
