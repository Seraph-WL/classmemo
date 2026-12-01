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
      '<div class="cm-buttons"><button class="btn btn-dark" type="submit">保存板书</button>' +
      '<button class="btn btn-light" type="button" data-act="modal-close">取消</button></div></form>',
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

const stories = [
  { title: '雨天的粉笔字', question: '小满为什么停下了手？找出一个动作，和同伴说说你的理解。', clue: '她把粉笔递出去，请同学看石缝里的水。她开始顺着雨水的走向观察这条“小河”。', paragraphs: [
    '下课时，操场上那条粉笔画的小河只剩一半。小满蹲下来，看见雨水绕过一颗石子，把岸边的白线轻轻推开。她本来想补一笔，手却停在半空。',
    '“明天再画吗？”身后的同学问。小满把粉笔递给他，指了指水沿着石缝拐弯的地方。“等雨停。你看，它刚给我们画了一条支流。”',
  ] },
  { title: '借来的月亮', question: '故事里的“月亮”是怎样从一楼升上二楼的？用自己的话复述。', clue: '圆镜把窗外的光反射到墙上。两人转动镜子，光斑就沿着墙移动了。', paragraphs: [
    '放学后，阿禾在楼梯拐角捡到一枚圆镜。她把镜面朝向窗口，墙壁上就多出一小块亮光。经过的同学停下来说，今天的月亮来得真早。',
    '失主跑下楼，一眼看见了墙上的光斑。她们一起把镜子慢慢转了半圈，让那轮小月亮从一楼的班牌升上二楼，等它越过窗框才各自回家。',
  ] },
  { title: '迟到的豆芽', question: '如果你负责填写周五的观察表，你会写什么？', clue: '可以写“种皮有一条细裂缝，还没有看见芽”。把看见的变化写下来，就能跟周一的记录比较。', paragraphs: [
    '周五的观察表上，第三组的豆子还是没有发芽。小航想在格子里画一片叶子，好让这一排看起来整齐。旁边的阿兰却写下：“种皮裂开了一点。”',
    '周一回来，一根弯弯的白芽已经顶出了棉花。小航翻到上一页，把手指停在那个小小的“裂”字上。他第一次觉得，记录一颗豆子的安静也很有意思。',
  ] },
  { title: '树叶的脉络', question: '在一片落叶上，你能找到几种粗细不同的叶脉？', clue: '先沿着叶柄找到最粗的一条，再从它向两边追踪细脉。把两条相连的脉络画下来。', paragraphs: [
    '捡起一片落叶，把背面朝上。指尖从叶柄慢慢滑向叶尖，常常能摸到一条凸起的线。沿着它向旁边看，又会发现许多更细的线。这些线就是叶脉。',
    '在一片活着的叶子里，叶脉支撑着柔软的叶片，也运送水分和养分。不同植物的叶脉有不同的样子。你可以把两片落叶放在一起，看看哪些线像网，哪些线几乎并排向前。'
  ] },
];

function readingCorner(u: Upstream) {
  const cls = u.curCls();
  if (!cls) return;
  u.UI.modal({ title: '图书角', cls: 'cm-modal cm-ink-dialog', noFocus: true, foot: false,
    body: '<p class="cm-ink-class"></p><div class="cm-reasons cm-reading-selection" role="group" aria-label="共读短文">' +
      stories.map((story, i) => button('story-' + i, story.title)).join('') +
      '</div><article class="cm-ink-page" aria-live="polite"></article>',
    mount(host: HTMLElement) {
      host.querySelector('.cm-ink-class')!.textContent = cls.name + ' · 班级共读';
      const page = host.querySelector('article')!;
      const buttons = stories.map((_, i) => action(host, 'story-' + i));
      function read(index: number) {
        const story = stories[index];
        buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(i === index)));
        const title = document.createElement('h3');
        title.textContent = story.title;
        page.replaceChildren(title);
        for (const paragraph of story.paragraphs) {
          const p = document.createElement('p'); p.textContent = paragraph; page.append(p);
        }
        const question = document.createElement('h4');
        question.textContent = '读后聊一聊';
        const prompt = document.createElement('p');
        prompt.className = 'cm-reading-question';
        prompt.textContent = story.question;
        const clue = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = '展开阅读提示';
        clue.append(summary, story.clue);
        page.append(question, prompt, clue);
      }
      buttons.forEach((b, i) => { b.onclick = () => read(i); });
      read(0);
      buttons[0].focus({ preventScroll: true });
    },
  });
}

const dialogues = [
  { name: '借文具', task: '一人向同桌借尺子，一人递出尺子。再用 pencil 替换 ruler，交换角色。',
    lines: [['Could I borrow your ruler?', '我能借一下你的尺子吗？'], ['Of course. Here you are.', '当然可以，给你。']] },
  { name: '挑绘本', task: '面前有海洋、太阳和小鸟三本绘本。轮流当小读者和图书管理员，说出自己的选择。',
    lines: [['Which book would you like?', '你想读哪本书？'], ['The one about the sea, please.', '我想读那本关于海洋的书。']] },
  { name: '看地球仪', task: '一人指向地球仪上的蓝色区域提问，另一人回答。然后找一片陆地，用 land 再说一次。',
    lines: [['What can you see on the globe?', '你在地球仪上看到了什么？'], ['I can see the ocean.', '我看到了海洋。']] },
  { name: '说天气', task: '看一眼窗外，轮流描述今天的天气。试着用 sunny、cloudy 或 rainy 替换回答里的天气词。',
    lines: [["What's the weather like today?", '今天天气怎么样？'], ["It's cloudy today.", '今天是阴天。']] },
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
  u.UI.modal({ title: '英语角', cls: 'cm-modal cm-ink-dialog', noFocus: true, foot: false, onClose: stop,
    body: '<p class="cm-ink-class"></p><label class="cm-field">选一个情境<select class="inp" data-dialogue>' +
      dialogues.map((lesson, i) => '<option value="' + i + '">' + lesson.name + '</option>').join('') +
      '</select></label><article class="cm-ink-card" aria-live="polite">' +
      '<small></small><p lang="en"></p><p class="cm-ink-translation"></p></article>' +
      '<div class="cm-buttons">' + button('speak', '听发音', true) + button('flip', '翻到回应') + button('next', '换一组') +
      '</div><p class="cm-ink-audio-status" role="status"></p><p class="cm-english-task"></p>',
    mount(host: HTMLElement) {
      host.querySelector('.cm-ink-class')!.textContent = cls.name + ' · 课堂用语';
      const card = host.querySelector('article')!, status = host.querySelector('[role="status"]')!;
      const play = action(host, 'speak'), flip = action(host, 'flip');
      const picker = host.querySelector<HTMLSelectElement>('[data-dialogue]')!;
      let index = 0, side = 0;
      function render() {
        stop();
        play.textContent = '听发音';
        status.textContent = '';
        const lesson = dialogues[index];
        picker.selectedIndex = index;
        host.querySelector('.cm-english-task')!.textContent = '同伴练习 · ' + lesson.task;
        const [english, translation] = lesson.lines[side];
        card.querySelector('small')!.textContent = (side ? 'B · 回应' : 'A · 提问') + ' · ' + (index + 1) + ' / ' + dialogues.length;
        card.querySelector('[lang="en"]')!.textContent = english;
        card.querySelector('.cm-ink-translation')!.textContent = translation;
        flip.textContent = side ? '翻回提问' : '翻到回应';
      }
      picker.onchange = () => { index = picker.selectedIndex; side = 0; render(); };
      flip.onclick = () => { side = 1 - side; render(); };
      action(host, 'next').onclick = () => { index = (index + 1) % dialogues.length; side = 0; render(); };
      play.onclick = () => {
        if (utterance) { stop(); play.textContent = '听发音'; return; }
        const synth = window.speechSynthesis;
        if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') {
          status.textContent = '当前设备未提供语音朗读。'; return;
        }
        const voices = synth.getVoices(), voice = voices.find(v => /^en(?:[-_]|$)/i.test(v.lang));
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
      render();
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
  u.UI.modal({title: period === 'week' ? '本周之星' : '本月之星', cls: 'cm-modal cm-ink-dialog', foot:false,
    body: '<p class="cm-hint">'+escapeMarkup(cls.name)+' · '+ (period === 'week' ? '本周一' : '本月一日') +'至今的课堂点评净积分</p>' +
      (rows ? '<ol class="cm-honors-list">'+rows+'</ol>' : '<p>本期还没有正积分记录。</p>')});
}

export function installInkClassActions(u: Upstream): () => void {
  const controller = new AbortController();
  const events = { capture: true, signal: controller.signal };
  function commitOpen(open: boolean) {
    const cls = u.curCls();
    if (!cls) return;
    const before = readInkBoard(cls);
    if (before.open !== open) {
      cls.cmChalkboard = { ...before, open };
      u.save(true);
      window.dispatchEvent(new Event('cm-board-change'));
    }
    for (const el of document.querySelectorAll<SVGElement>(boardSelector)) {
      (el.closest<SVGElement>('.cm-ink-board') ?? el).style.setProperty('--cm-board-progress', open ? '1' : '0');
      const hint = el.querySelector('title');
      if (hint) hint.textContent = open ? '合上黑板' : '拉开黑板';
      el.setAttribute('aria-pressed', String(open));
      el.setAttribute('aria-label', open ? '合上黑板' : '拉开黑板');
    }
  }
  const actions: Record<string, () => void> = {
    'cm-board-toggle': () => commitOpen(!readInkBoard(u.curCls()).open),
    'cm-board-toggle-right': () => commitOpen(!readInkBoard(u.curCls()).open),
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
      u.UI.modal({title:birthday ? '本月寿星' : '进步之星',cls:'cm-modal cm-ink-dialog',foot:false,
        body:'<p class="cm-hint">'+escapeMarkup(cls.name)+'</p><ul class="cm-honors-list">'+list.map(item =>
          '<li><b>'+escapeMarkup(item.name)+'</b><strong>'+escapeMarkup(item.date)+'</strong></li>').join('')+'</ul>'});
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
    const shortcut = key === 'duty-open' || key === 'ctt-open';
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

  let drag: { el: SVGElement; id: number; classId: string; open: boolean; startX: number; direction: number; travel: number; progress: number; moved: boolean } | undefined;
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
    const open = readInkBoard(cls).open;
    drag = { el, id: e.pointerId, classId: cls.id, open, startX: e.clientX,
      direction: Math.abs(offset) <= 6 ? 0 : Math.sign(offset), travel: Math.max(1, rect.width / 4), progress: Number(open), moved: false };
    el.setAttribute('data-dragging', '');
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
    d.progress = Math.max(0, Math.min(1, Number(d.open) + dx * d.direction / d.travel));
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
