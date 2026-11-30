import {
  characterDuties, characterPreset, readCustomCharacters, resolveCharacterLook, type CharacterPerson,
} from '@classmemo/shared';
import { mountCharacterPicker } from './character-library';
import type { Upstream } from './runtime';
import './character-controls.css';

export function installCharacterControls(u: Upstream) {
  const cleanups = new Map<HTMLElement, () => void>();
  const settingsBody = u.renderSetBody;
  const studentForm = u.openStudentForm;
  function removeDetached() {
    for (const [element, dispose] of cleanups) {
      if (!element.isConnected) { dispose(); cleanups.delete(element); }
    }
  }

  function control(person: CharacterPerson, kind: 'teacher' | 'student') {
    const details = document.createElement('details');
    details.className = 'cm-role-options';
    const summary = document.createElement('summary');
    const art = document.createElement('span');
    const name = document.createElement('strong');
    const choose = document.createElement('span');
    choose.textContent = '更换形象';
    choose.className = 'cm-role-change';
    const host = document.createElement('div');
    host.className = 'cm-role-host';
    function update() {
      const library = readCustomCharacters(u.S.settings.characterLibrary);
      const look = resolveCharacterLook(person, kind, library);
      const chosen = library.find(row => row.id === person.characterId);
      name.textContent = chosen?.name || characterPreset(look?.baseId)?.roleName || (kind === 'teacher' ? '教师形象' : '学生形象');
      art.innerHTML = kind === 'teacher' ? u.ART.teacherAvatar(person, 44, false) : u.ART.avatar(person, 44, { bg: false });
    }
    update();
    summary.append(art, name, choose);
    details.append(summary, host);
    let picker: ReturnType<typeof mountCharacterPicker> | undefined;
    details.addEventListener('toggle', () => {
      if (!details.open || picker) return;
      picker = mountCharacterPicker(u, host, { person, kind, onApply: id => {
        if (id) person.characterId = id; else delete person.characterId;
        if (kind === 'teacher') { u.save(true); u.UI.refreshSide(); }
        update();
      } });
      cleanups.set(details, picker);
    });
    host.addEventListener('classmemo-characters-changed', () => { update(); u.UI.refreshSide(); });
    return { details, refresh() { update(); picker?.refresh(); } };
  }

  u.renderSetBody = function (...args: unknown[]) {
    settingsBody.apply(this, args);
    removeDetached();
    if (u.SetP?.sec !== 'profile') return;
    const genders = document.querySelector<HTMLElement>('#setBody .gender-pick');
    const person = u.S?.settings?.teacher;
    if (!genders || !person) return;
    const entry = control(person, 'teacher');
    const panel = genders.closest('.panel')!;
    panel.querySelector('.panel-title')!.textContent = '个人信息';
    // The profile owns the teacher's gender, while artwork can be chosen independently.
    genders.classList.add('cm-role-genders');
    for (const button of genders.querySelectorAll<HTMLButtonElement>('[data-g]')) {
      button.textContent = button.dataset.g === 'F' ? '女老师' : '男老师';
      button.setAttribute('aria-pressed', String(button.dataset.g === person.gender));
    }
    panel.append(entry.details);
    panel.querySelector('input[data-path="teacher.subject"]')?.addEventListener('input', () => {
      queueMicrotask(entry.refresh); // let the upstream input handler update the teacher first
    });
  };
  if (studentForm) u.openStudentForm = function (...args: unknown[]) {
    studentForm.apply(this, args);
    removeDetached();
    const cls = document.querySelector<HTMLSelectElement>('#modalHost #fCls');
    const person = u.Stu?.form as CharacterPerson | undefined;
    if (!cls || !person) return;
    let role = document.querySelector<HTMLInputElement>('#modalHost #fRole');
    let list = document.querySelector<HTMLDataListElement>('#modalHost #roleList');
    if (!list) { list = document.createElement('datalist'); list.id = 'roleList'; }
    if (!role) {
      role = document.createElement('input'); role.className = 'inp'; role.id = 'fRole'; role.setAttribute('list', list.id);
      role.value = typeof person.role === 'string' ? person.role : '';
    }
    role.maxLength = 80;
    const field = role.closest('.field') || document.createElement('div'); field.className = 'field';
    let label = field.querySelector('label');
    if (!label) { label = document.createElement('label'); field.append(label, role); }
    label.textContent = '班级职务'; label.htmlFor = role.id;
    role.placeholder = '选填，如数学课代表、班长';
    list.replaceChildren(...characterDuties.map(value => new Option(value)));
    field.append(list);
    const entry = control(person, 'student');
    cls.closest('.field')!.after(field, entry.details);
    role.addEventListener('input', () => { person.role = role.value.trim(); entry.refresh(); });
    document.querySelector('#modalHost #fGender')?.addEventListener('click', () => queueMicrotask(entry.refresh));
  };
  const observer = new MutationObserver(removeDetached);
  for (const id of ['main', 'modalHost', 'app']) {
    const node = document.getElementById(id);
    if (node) observer.observe(node, { childList: true, subtree: true });
  }
  return () => {
    observer.disconnect();
    for (const dispose of cleanups.values()) dispose();
    cleanups.clear();
    u.renderSetBody = settingsBody;
    if (studentForm) u.openStudentForm = studentForm;
  };
}
