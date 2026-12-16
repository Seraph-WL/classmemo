import { assistantSvg, characterSvg, type ClassroomSnapshot, type DesktopBridge, type WorkbenchState } from '@classmemo/shared';
import { errorMessage } from '../api';
import { copyPrompt, protectedPrompt } from '../model-prompts';
import type { Upstream } from './runtime';
import { birthdayDocument, birthdayPrompt, cardSnapshot, DraftRefinement, escapeMarkup as esc, praiseSnapshot, preferences, savePraise, studentCharacterLook, studentClass, undoPraise, type Praise } from './classroom-model';

type Publish = (snapshot: ClassroomSnapshot) => Promise<void>;
export function button(action: string, label: string, primary = false) {
  return '<button type="button" class="btn btn-sm ' + (primary ? 'btn-dark' : 'btn-light') + '" data-cm="' + action + '">' + label + '</button>';
}
export function action(host: ParentNode, key: string) {
  return host.querySelector<HTMLButtonElement>('[data-cm="' + key + '"]')!;
}
function field(host: ParentNode, key: string) {
  return host.querySelector<HTMLInputElement>('[name="' + key + '"]')!;
}
function roster(u: Upstream, sid?: string) {
  const cls = studentClass(u, sid);
  if (!cls?.students.length) throw Error('请先在这个班级添加学生。');
  const options = cls.students.map(s => '<option value="' + esc(s.id) + '"' + (sid === s.id ? ' selected' : '') + '>' + esc(u.stuNm(s)) + '</option>');
  return '<label class="cm-field">学生 · ' + esc(cls.name) + '<select class="inp" name="student">' + options.join('') + '</select></label>';
}
export function history(u: Upstream, sid: string, cid?: string) {
  return (u.S.records as Praise[]).filter(r => r.source === 'classmemo-praise' && r.sid === sid && (!cid || r.cid === cid)).slice(0, 6);
}
// The action carries only the saved record ID. The main process reads the public observation.
export function shareObservationButton(r: Praise) {
  return '<button type="button" class="btn btn-sm btn-light" data-act="cm-share-observation" data-id="' +
    esc(r.id) + '">分享给班主任</button>';
}
export function historyRow(r: Praise) {
  return '<div class="cm-row-text"><b>' + esc(r.reason) + '</b>' + (r.detail ? '<p>' + esc(r.detail) + '</p>' : '') +
    '<small>' + esc(r.date) + (r.pointId ? ' · +1 分' : ' · 仅记录') + '</small></div>';
}

export type SaveObservationText = (index: number, before: WorkbenchState, after: WorkbenchState) => Promise<void>;

export function editObservation(u: Upstream, id: string, sid: string, saveText: SaveObservationText) {
  const index = u.S.records.findIndex((r: WorkbenchState) => r.id === id && r.sid === sid);
  if (index < 0) return;
  const tab = u.Stu.tab;
  let before = u.S.records[index] as WorkbenchState;
  const praise = before.source === 'classmemo-praise';
  const initial = String((praise ? before.detail : before.text) || '');
  let hasDraft = () => false;
  u.UI.modal({ title: praise ? '编辑补充观察' : '编辑观察', cls: 'cm-modal', hasUnsavedChanges: () => hasDraft(),
    body: (praise ? '<p>' + esc(before.reason) + '</p>' : '') +
      '<label class="cm-field">' + (praise ? '补充观察 · 仅老师可见' : '观察内容') +
      '<textarea class="ta" name="observation" rows="4"></textarea></label><p role="alert" hidden></p>',
    foot: '<button class="btn btn-light" data-act="modal-close">取消</button>' + button('save-observation', '保存', true),
    mount(host: HTMLElement) {
      const input = host.querySelector<HTMLTextAreaElement>('[name="observation"]')!;
      input.value = initial;
      hasDraft = () => input.value !== initial;
      if (praise) input.maxLength = 2400;
      const submit = action(host, 'save-observation'), notice = host.querySelector<HTMLElement>('[role="alert"]')!;
      const update = () => { submit.disabled = (!praise && !input.value.trim()) || (input.value.trim() === initial && notice.hidden); };
      input.oninput = update;
      update();
      submit.onclick = async () => {
        if (submit.disabled) return;
        const value = input.value.trim();
        const after: WorkbenchState = { ...before, text: praise ? before.reason + (value ? '：' + value : '') : value };
        if (praise) {
          if (value) after.detail = value;
          else delete after.detail;
        }
        input.readOnly = true; submit.disabled = true; submit.textContent = '保存中…';
        try {
          await saveText(index, before, after);
          if (input.isConnected) { u.UI.closeModal(); u.openStudent(sid, tab); u.UI.toast('观察已保存'); }
        } catch (error) {
          if (u.S.records[index] === after) before = after;
          notice.textContent = errorMessage(error); notice.hidden = false;
          input.readOnly = false; submit.textContent = '重试保存'; update();
        }
      };
    },
  });
}

export function refreshPrivate(u: Upstream) {
  if (u.UI.page === 'class') { u.drawScene(); u.renderDock(); u.Cls.renderRail(); }
  if (u.UI.drawerSid) u.openStudent(u.UI.drawerSid, u.Stu.tab);
}
export function feedbackDialog(u: Upstream, publish: Publish, sid?: string, initialReason = '') {
  const reasons = ['认真倾听', '表达清楚', '提出问题', '协助同伴', '坚持尝试'];
  u.UI.hideCard();
  let hasDraft = () => false;
  u.UI.modal({ title: '记录课堂表现', cls: 'cm-modal', noFocus: true,
    foot: '<button type="button" class="btn btn-light" data-act="cm-dismiss-modal">完成</button>',
    hasUnsavedChanges: () => hasDraft(),
    body: roster(u, sid) + '<div class="cm-field"><label for="cm-reason">具体表现</label><div class="cm-reasons">' +
      reasons.map(r => button('reason', r)).join('') + '</div><input class="inp" id="cm-reason" name="reason" maxlength="240" placeholder="选择一项，或写下观察到的行为" value="' + esc(initialReason) + '"></div>' +
      '<label class="cm-field">补充观察 <small>仅老师可见</small><textarea class="ta" name="detail" rows="2" maxlength="2400" placeholder="可填写当时的情境或学生的做法"></textarea></label>' +
      '<div class="cm-actions"><label class="chk"><input type="checkbox" name="point"' + (preferences(u).pointByDefault ? ' checked' : '') + '>同时加 1 分</label>' + button('save', '保存记录', true) + '</div>' +
      '<section class="cm-history"><h3>最近的表现记录</h3><p class="cm-hint">选择「展示」时，学生屏只显示姓名和具体表现。</p><div data-history></div></section>',
    mount(host: HTMLElement) {
      const reason = field(host, 'reason'), detail = field(host, 'detail'), student = field(host, 'student'), point = field(host, 'point');
      const refreshHistory = () => {
        const target = host.querySelector('[data-history]')!;
        const records = history(u, student.value, studentClass(u, student.value)?.id);
        target.innerHTML = records.length ? '' : '<p class="cm-empty">这位学生还没有表现记录。</p>';
        for (const r of records) {
          const row = document.createElement('div'); row.className = 'cm-history-row';
          row.innerHTML = historyRow(r) + shareObservationButton(r) + button('display', '展示') + button('undo', '撤销');
          action(row, 'display').onclick = () => {
            const live = u.S.records.find((x: Praise) => x.id === r.id && x.source === 'classmemo-praise');
            if (live) void publish(praiseSnapshot(u, live)).catch(e => u.UI.toast(errorMessage(e)));
          };
          action(row, 'undo').onclick = () => { if (undoPraise(u, r.id)) { refreshPrivate(u); u.UI.toast('已撤销这条表现记录'); } refreshHistory(); };
          target.append(row);
        }
      };
      const save = action(host, 'save');
      const drafts = new Map<string, { reason: string; detail: string; point: boolean }>();
      let current = student.value;
      const prefilled = new Map([[current,initialReason]]);
      const edited = (id: string, text: string, note: string, award: boolean) => !!note.trim() ||
        (!!text.trim() && (text !== (prefilled.get(id) || '') || award !== preferences(u).pointByDefault));
      hasDraft = () => edited(current,reason.value,detail.value,point.checked) ||
        [...drafts].some(([id,draft]) => id !== current && edited(id,draft.reason,draft.detail,draft.point));
      const highlight = () => {
        host.querySelectorAll('[data-cm="reason"]').forEach(b => b.setAttribute('aria-pressed', String(b.textContent === reason.value)));
        save.disabled = !reason.value.trim();
      };
      for (const b of host.querySelectorAll<HTMLButtonElement>('[data-cm="reason"]')) b.onclick = () => {
        reason.value = reason.value === b.textContent ? '' : b.textContent!;
        highlight();
      };
      const restore = () => {
        const draft = drafts.get(current);
        reason.value = draft?.reason || '';
        detail.value = draft?.detail || '';
        point.checked = draft?.point ?? preferences(u).pointByDefault;
        highlight(); refreshHistory();
      };
      reason.oninput = highlight;
      student.onchange = () => {
        drafts.set(current, {reason: reason.value, detail: detail.value, point: point.checked});
        current = student.value;
        restore();
      };
      save.onclick = () => {
        if (save.disabled) return;
        try {
          savePraise(u, current, reason.value, detail.value, point.checked);
          drafts.delete(current); prefilled.delete(current);
          restore();
          refreshPrivate(u);
          u.UI.toast('已保存表现记录');
        } catch (e) { u.UI.toast(errorMessage(e)); }
      };
      highlight(); refreshHistory();
    },
  });
}

const defaultWish = '生日快乐！愿你在新的一岁里，继续做喜欢的事，也发现更多让自己开心的小事。';
export function birthdayDialog(u: Upstream, bridge: DesktopBridge, publish: Publish, sid?: string) {
  const job = new DraftRefinement();
  const drafts = new Map<string, string>();
  let version = 0;
  u.UI.hideCard();
  u.UI.modal({ title: '生日祝福', cls: 'cm-modal', noFocus: true,
    foot: '<button type="button" class="btn btn-light" data-act="cm-dismiss-modal">完成</button>',
    body: roster(u, sid) + '<label class="cm-field">祝福正文<textarea class="ta" name="wish" rows="3" maxlength="1200"></textarea></label>' +
      '<div class="cm-birthday-tools">' + button('ai', 'AI 润色') + button('cancel', '停止润色') + button('prompt', '复制脱敏提示词') +
      '<span class="cm-ai-icon" aria-hidden="true"></span><span role="status" class="cm-hint"></span></div>' +
      '<textarea hidden readonly class="ta" rows="4" name="prompt" aria-label="手动复制脱敏提示词"></textarea>' +
      '<button class="cm-preview-toggle" type="button" data-cm="preview" aria-expanded="true">贺卡预览</button><div class="cm-birthday-preview"></div>' +
      '<div class="cm-actions cm-export">' + button('copy', '复制正文') + button('pdf', '导出 PDF') + button('print', '打印') + button('display', '课堂展示', true) + '</div>',
    onClose: () => { version++; job.cancel(); },
    mount(host: HTMLElement) {
      const student = field(host, 'student'), wish = field(host, 'wish'), preview = host.querySelector<HTMLElement>('.cm-birthday-preview')!;
      const status = host.querySelector<HTMLElement>('[role="status"]')!;
      const manualPrompt = field(host, 'prompt');
      const selected = () => {
        const cls = studentClass(u, student.value), s = cls?.students.find(s => s.id === student.value);
        if (!cls || !s) throw Error('找不到这位学生。');
        return { cls, s };
      };
      const renderRecipient = () => {
        const { s } = selected();
        preview.innerHTML = '<span class="cm-portrait">' + characterSvg({ seed: s.id, look: studentCharacterLook(u, s), pose: 'wave' }, 76) + '</span><div><small>生日快乐</small><strong>' + esc(s.name) + '</strong><p></p></div>';
        renderMessage();
      };
      const renderMessage = () => { preview.querySelector('p')!.textContent = wish.value; };
      const busy = (on: boolean) => {
        action(host, 'cancel').hidden = !on;
        for (const key of ['ai', 'prompt', 'copy', 'display', 'print', 'pdf']) action(host, key).disabled = on;
      };
      const icon = host.querySelector<HTMLElement>('.cm-ai-icon')!;
      const stop = () => { version++; job.cancel(); busy(false); icon.replaceChildren(); };
      wish.oninput = () => {
        manualPrompt.hidden = true;
        drafts.set(student.value, wish.value);
        if (action(host, 'ai').disabled) { stop(); status.textContent = '已保留你的修改。'; }
        renderMessage();
      };
      student.onchange = () => { stop(); manualPrompt.hidden = true; status.textContent = ''; wish.value = drafts.get(student.value) ?? defaultWish; renderRecipient(); };
      action(host, 'preview').onclick = e => {
        preview.hidden = !preview.hidden;
        (e.currentTarget as HTMLElement).setAttribute('aria-expanded', String(!preview.hidden));
      };
      action(host, 'prompt').onclick = async () => {
        const draft = wish.value;
        if (!draft.trim()) { status.textContent = '请先写下祝福正文。'; return; }
        const ticket = ++version;
        manualPrompt.hidden = true;
        try {
          const prompt = birthdayPrompt(u, draft).map(m => m.content).join('\n\n');
          const material = await protectedPrompt(prompt, bridge, u.S.classes.flatMap((c: WorkbenchState) => c.students));
          if (ticket !== version || wish.value !== draft) return;
          const copied = await copyPrompt(material);
          if (ticket !== version || wish.value !== draft) return;
          if (copied) status.textContent = '已复制提示词，已隐去名单里的姓名和别名。';
          else {
            status.textContent = '剪贴板不可用，请选中下方提示词复制。';
            manualPrompt.hidden = false; manualPrompt.value = material; manualPrompt.select();
          }
        } catch (error) { if (ticket === version) status.textContent = errorMessage(error); }
      };
      action(host, 'ai').onclick = async () => {
        manualPrompt.hidden = true;
        if (!wish.value.trim()) { status.textContent = '请先写下祝福正文。'; return; }
        if (!u.AIC?.ready?.()) { status.textContent = '尚未配置模型。可复制脱敏提示词，或到「设置 → 模型与语音」配置文本模型。'; return; }
        const ticket = ++version, prompt = birthdayPrompt(u, wish.value);
        busy(true); icon.innerHTML = assistantSvg(26, 'working'); status.textContent = '正在润色…';
        try {
          const applied = await job.run(() => wish.value, text => {
            if (text.length > 1200) throw Error('润色结果过长，已保留原稿。');
            wish.value = text; drafts.set(student.value, text); renderMessage();
          }, signal => u.AIC.complete(prompt, { capability: 'text', signal, maxTokens: 500 }));
          if (version === ticket && applied) { icon.innerHTML = assistantSvg(26, 'done'); status.textContent = '已润色，可继续修改。'; }
        } catch (e) { if (version === ticket) { icon.replaceChildren(); status.textContent = errorMessage(e); } }
        finally { if (version === ticket) busy(false); }
      };
      action(host, 'cancel').onclick = () => { stop(); status.textContent = '已停止润色，保留原稿。'; };
      action(host, 'copy').onclick = () => { if (wish.value.trim()) u.copyText(wish.value); else status.textContent = '请先填写祝福正文。'; };
      for (const format of ['pdf', 'print'] as const) action(host, format).onclick = async () => {
        if (!wish.value.trim()) { status.textContent = '请先填写祝福正文。'; return; }
        const { s } = selected();
        try {
          const result = await bridge.printDocument({ html: birthdayDocument(s.name, wish.value, s.id, studentCharacterLook(u, s)), title: s.name + ' · 生日祝福', format });
          status.textContent = result.cancelled ? '已取消。' : format === 'pdf' ? '已导出 PDF。' : '已发送至打印机。';
        } catch (e) { status.textContent = errorMessage(e); }
      };
      action(host, 'display').onclick = async () => {
        try {
          const { s, cls } = selected();
          await publish(cardSnapshot(u, 'birthday', cls, s.id, wish.value));
          status.textContent = '祝福已展示。';
        } catch (e) { status.textContent = errorMessage(e); }
      };
      wish.value = defaultWish; busy(false); renderRecipient();
    },
  });
}
