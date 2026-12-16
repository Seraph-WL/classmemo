import type { CurriculumRange } from '@classmemo/shared';
import {
  chapterIndex, chapterLabel, chapterMatches, editionLabel, matchesQuestion, volumeLabel,
  type ChapterFilter, type ChapterMatch, type ChapterQuestion,
} from './chapter-index';
import type { WorkstationRepository } from './repository';
import type { Upstream } from './runtime';
import './chapter-filters.css';

type Surface = 'qbank' | 'qpaper';
type Index = ReturnType<typeof chapterIndex>;
const empty = (): ChapterFilter => ({ edition:'', volume:'', chapter:'', confirmed:false });
const options = [
  ['edition','教材版本',editionLabel],['volume','册次',volumeLabel],['chapter','章节',chapterLabel],
] as const;
const caption = (r: CurriculumRange) => [editionLabel(r),volumeLabel(r),chapterLabel(r)].join(' · ');

function linkChapter(u: Upstream, selected: ChapterQuestion[], index: Index) {
  if (!selected.length) return;
  const subjects = new Set(selected.map(q => q.sub?.trim()).filter(Boolean));
  if (subjects.size > 1) { u.UI.toast('请先选择同一学科的题目。'); return; }
  const subject = selected[0].sub || [...subjects][0] || u.S.settings.teacher.subject;
  const ranges = index.catalog.filter(range => range.subject === subject);
  const initial = selected.length === 1 ? index.matches.get(selected[0].id)?.[0]?.range : undefined;
  const bound = selected.filter(q => q.teachingRange).length;
  u.UI.modal({
    title: '关联教材章节 · ' + selected.length + ' 道题', cls:'cm-modal', foot:false,
    body: '<form class="cm-chapter-form">' +
      '<label>使用已有教学范围<select class="sel" name="preset"><option value="">手动填写</option></select></label>' +
      '<label>学段<select class="sel" name="stage"><option>小学</option><option>初中</option><option>高中</option></select></label>' +
      '<label>年级<input class="inp" name="grade" maxlength="24" required></label>' +
      '<label>教材版本<input class="inp" name="edition" maxlength="80" required placeholder="如 人教版"></label>' +
      '<label>册次<input class="inp" name="volume" maxlength="60" required placeholder="如 上册"></label>' +
      '<label>章节<input class="inp" name="chapter" maxlength="160" required placeholder="填写教材中的章或节"></label>' +
      '<p class="cm-hint"></p><p role="alert"></p><div class="cm-buttons">' +
      '<button class="btn btn-light" type="button" data-act="modal-close">取消</button>' +
      '<button class="btn btn-dark" type="submit">保存关联</button></div></form>',
    mount(host: HTMLElement) {
      const form = host.querySelector<HTMLFormElement>('.cm-chapter-form')!;
      const field = (key: string) => form.elements.namedItem(key) as HTMLInputElement | HTMLSelectElement;
      const preset = field('preset') as HTMLSelectElement;
      ranges.forEach((range,i) => preset.add(new Option(caption(range),String(i))));
      preset.parentElement!.hidden = !ranges.length;
      form.querySelector('.cm-hint')!.textContent = subject + ' · 保留原有知识点和已组好的试卷。' +
        (bound ? '保存后会替换其中 ' + bound + ' 道题原来的教材范围。' : '');
      const fields = ['stage','grade','edition','volume','chapter'] as const;
      function fill(range?: CurriculumRange) {
        for (const key of fields) field(key).value = range?.[key] || '';
        field('stage').value ||= u.S.settings.stage;
        field('grade').value ||= selected[0].grade || u.S.settings.grade || '';
      }
      fill(initial);
      preset.onchange = () => fill(preset.value ? ranges[Number(preset.value)] : undefined);
      form.onsubmit = event => {
        event.preventDefault();
        const value = (key: string) => field(key).value.trim();
        if (fields.some(key => !value(key))) {
          form.querySelector('[role=alert]')!.textContent = '请填写完整的教材范围。';
          return;
        }
        const chosen = preset.value ? ranges[Number(preset.value)] : undefined;
        const reuse = chosen && fields.every(key => chosen[key] === value(key));
        for (const q of selected) {
          q.sub ||= subject;
          q.grade = value('grade');
          q.teachingRange = {subject,grade:q.grade,stage:value('stage') as CurriculumRange['stage'],chapter:value('chapter'),
            edition:value('edition'),volume:value('volume'),knowledgePoints:[...(q.kp || [])],syllabus:reuse ? chosen.syllabus : ''};
        }
        u.QB.sel = {};
        u.save(true);
        u.UI.closeModal();
        u.UI.go('qbank');
        u.UI.toast('已关联 ' + selected.length + ' 道题');
      };
    },
  });
}

function filterBar(index: Index, selection: ChapterFilter, redraw: () => void) {
  const bar = document.createElement('div');
  bar.className = 'cm-chapter-filters';
  bar.setAttribute('role','group');
  bar.setAttribute('aria-label','教材章节筛选');
  const change = (key: string) => {
    redraw();
    document.querySelector<HTMLElement>('.cm-chapter-filters [name="' + key + '"]')?.focus({preventScroll:true});
  };
  let available = [...index.matches.values()].flat();
  for (const [key,label,read] of options) {
    const choices = new Set(available.map(m => read(m.range)));
    const field = document.createElement('select');
    field.name = key;
    field.className = 'sel';
    field.dataset.chg = 'cm-chapter-filter';
    field.setAttribute('aria-label',label);
    field.add(new Option('全部' + label,''));
    if (selection[key]) choices.add(selection[key]);
    for (const text of [...choices].sort((a,b) => a.localeCompare(b,'zh-CN',{numeric:true}))) field.add(new Option(text,text));
    field.value = selection[key];
    field.disabled = !choices.size;
    field.onchange = () => {
      selection[key] = field.value;
      if (key === 'edition') selection.volume = '';
      if (key !== 'chapter') selection.chapter = '';
      change(key);
    };
    if (field.value) available = available.filter(m => read(m.range) === field.value);
    bar.append(field);
  }
  const check = document.createElement('label');
  check.className = 'chk';
  check.innerHTML = '<input type="checkbox" name="confirmed" data-chg="cm-chapter-filter">仅看已关联';
  const box = check.querySelector('input')!;
  box.checked = selection.confirmed;
  box.onchange = () => { selection.confirmed = box.checked; change('confirmed'); };
  bar.append(check);
  if (Object.values(selection).some(Boolean)) {
    const clear = document.createElement('button');
    clear.type = 'button'; clear.className = 'btn btn-xs btn-ghost'; clear.textContent = '清除教材筛选';
    clear.onclick = () => { Object.assign(selection,empty()); change('edition'); };
    bar.append(clear);
  } else if (![...index.matches.values()].some(items => items.length)) {
    const hint = document.createElement('small');
    hint.textContent = '可在题库勾选题目后关联教材章节。';
    bar.append(hint);
  }
  return bar;
}

function decorate(u: Upstream, target: HTMLElement, index: Index, selection: ChapterFilter, surface: Surface, picker: { open: boolean }) {
  const bank = surface === 'qbank';
  const container = target.querySelector(bank ? '.q-filter' : '.qp-bank-f');
  if (!container) return;
  const active = Object.values(selection).some(Boolean);
  const bar = filterBar(index,selection, () => bank ? u.UI.go('qbank') : u.renderQpBank());
  if (bank) container.after(bar);
  else {
    const details = document.createElement('details');
    details.className = 'cm-chapter-picker';
    details.open = picker.open;
    const summary = document.createElement('summary');
    summary.textContent = '按教材筛选';
    if (active) {
      const chip = document.createElement('span');
      chip.textContent = [selection.edition,selection.volume,selection.chapter,selection.confirmed && '仅看已关联'].filter(Boolean).join(' · ');
      chip.title = chip.textContent;
      summary.append(chip);
    }
    details.ontoggle = () => { if (details.isConnected) picker.open = details.open; };
    // A selection can synchronously replace the panel before the toggle event.
    details.addEventListener('change', () => { picker.open = details.open; }, true);
    details.append(summary,bar);
    container.after(details);
  }
  for (const card of target.querySelectorAll(bank ? '.q-card' : '.qp-bq')) {
    const id = card.querySelector<HTMLElement>('[data-id]')?.dataset.id;
    const matches = index.matches.get(id || '')?.filter((m: ChapterMatch) => chapterMatches(m,selection));
    if (!matches?.length) continue;
    const inferred = matches[0].source === '按知识点推测';
    if (inferred && !active) continue;
    const tag = document.createElement('span');
    tag.className = inferred ? 'cm-chapter-hint' : 'tag cm-chapter-tag';
    tag.textContent = (inferred ? '约属 ' : matches[0].source + ' · ') + chapterLabel(matches[0].range) +
      (matches.length > 1 ? ' 等 ' + matches.length + ' 处' : '');
    tag.title = matches.map(m => m.source + ' · ' + caption(m.range)).join('\n');
    card.querySelector('.q-tags')?.append(tag);
  }
  const setPoints = target.querySelector('[data-act="qb-sel-kp"]');
  if (bank && setPoints) {
    const link = document.createElement('button');
    link.type = 'button'; link.className = 'btn btn-sm btn-light'; link.textContent = '关联教材章节';
    link.onclick = () => linkChapter(u, u.qbSelected(), index);
    setPoints.after(link);
  }
}

export function installChapterFilters(u: Upstream, repository?: Pick<WorkstationRepository,'rawKey'>) {
  const page = u.UI.pages?.qbank, paginate = u.UI.cmPaginate;
  if (!page?.render || !paginate || !u.renderQpBank) return () => {};
  const render = page.render, renderPicker = u.renderQpBank;
  const filters = {qbank:empty(), qpaper:empty()};
  const picker = { open: false };
  let index: Index;
  u.UI.cmPaginate = (surface:string, rows:ChapterQuestion[], size:number, filter:unknown) => {
    if (surface !== 'qbank' && surface !== 'qpaper') return paginate(surface,rows,size,filter);
    index = chapterIndex(u.S,id => repository?.rawKey('question',id) || id);
    const selected = filters[surface];
    // Both renderers pass a freshly filtered and sorted list and use its
    // length for the empty state and selection count. Never mutate S.qb.
    if (rows === u.S.qb) rows = rows.slice();
    let kept = 0;
    for (const row of rows) if (matchesQuestion(index.matches.get(row.id) || [],selected)) rows[kept++] = row;
    rows.length = kept;
    return paginate(surface,rows,size,[filter,selected]);
  };
  page.render = (main:HTMLElement, ...args:unknown[]) => {
    render.call(page,main,...args);
    if (index) decorate(u,main,index,filters.qbank,'qbank',picker);
  };
  u.renderQpBank = () => {
    renderPicker.call(u);
    const el = document.getElementById('qpBank');
    if (el && index) decorate(u,el,index,filters.qpaper,'qpaper',picker);
  };
  return () => { page.render = render; u.renderQpBank = renderPicker; u.UI.cmPaginate = paginate; };
}
