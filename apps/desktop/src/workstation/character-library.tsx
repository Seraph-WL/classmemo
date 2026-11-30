import { useState, type CSSProperties, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Check, Pencil, Plus, Search, Upload } from 'lucide-react';
import {
  characterPreset, characterPresets, characterSvg, maxCharacterNameLength, maxCustomCharacters,
  attachmentIdFromUrl, readCustomCharacters, resolveCharacterLook, type CharacterPerson, type CustomCharacter,
} from '@classmemo/shared';
import type { Upstream } from './runtime';
import { importCharacterImage } from './character-image';
import { Pagination } from '../components/Pagination';
import './character-library.css';

type PersonKind = 'teacher' | 'student';
type Options = { kind: PersonKind; person: CharacterPerson; onApply: (id: string) => void };
type Preset = typeof characterPresets[number];
type Look = ReturnType<typeof resolveCharacterLook>;
type Direction = 'front' | 'back';
type Entry = { id: string; name: string; base: Preset; custom?: CustomCharacter };
const kinds = { teacher: '教师', representative: '课代表', committee: '班委' } as const;
const genderName = { F: '女', M: '男' };
const pageSize = 6;
const roleOf = (base: Preset): PersonKind => base.kind === 'teacher' ? 'teacher' : 'student';
const accentStyle = (accent: string): CSSProperties => ({ '--cm-character-accent': accent } as CSSProperties);

function libraryEntries(library: CustomCharacter[]): Entry[] {
  return library.flatMap(custom => {
    const base = characterPreset(custom.baseId);
    return base ? [{ id: custom.id, name: custom.name, base, custom }] : [];
  });
}

function Figure({ look, kind, seed, direction = 'front', size = 50 }: {
  look: Look; kind: PersonKind; seed: string; direction?: Direction; size?: number;
}) {
  const svg = characterSvg({ seed, look, role: kind, view: direction, pose: 'standing' }, size);
  return <span className="cm-char-figure" aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />;
}

function Labeled({ title, children }: { title: string; children: ReactNode }) {
  return <label className="cm-char-field"><span>{title}</span>{children}</label>;
}

function CharacterEditor({ initial, existing, onCancel, onSave }: {
  initial: CustomCharacter; existing: boolean; onCancel: () => void; onSave: (next: CustomCharacter) => string;
}) {
  const [draft, setDraft] = useState(initial);
  const [pending, setPending] = useState({ front: false, back: false });
  const [error, setError] = useState('');
  const base = characterPreset(draft.baseId)!;
  const availableKinds = Object.keys(kinds) as Preset['kind'][];
  const sameIdentityType = availableKinds.filter(kind => !existing || (kind === 'teacher') === (base.kind === 'teacher'));
  function prototype(kind: Preset['kind'], gender: Preset['gender']) {
    const choices = characterPresets.filter(item => item.kind === kind && item.gender === gender);
    const next = choices.find(item => item.key === base.key) ?? choices[0];
    setDraft(current => ({ ...current, baseId: next.id, accent: current.accent === base.color ? next.color : current.accent }));
  }
  async function upload(direction: Direction, file: File) {
    setPending(value => ({ ...value, [direction]: true }));
    setError('');
    try {
      const image = await importCharacterImage(file);
      setDraft(current => ({ ...current, [direction === 'front' ? 'frontImage' : 'backImage']: image }));
    } catch (e) {
      setError(e instanceof Error ? e.message : '无法转换图片，请重新选择。');
    } finally {
      setPending(value => ({ ...value, [direction]: false }));
    }
  }
  function save() {
    if (!draft.name.trim()) return setError('请填写角色名称。');
    setError(onSave({ ...draft, name: draft.name.trim() }));
  }
  return <div className="cm-char-editor">
    <h4>{existing ? '编辑角色' : '新建角色'}</h4>
    <Labeled title="角色名称"><input className="inp" value={draft.name} maxLength={maxCharacterNameLength}
      autoFocus placeholder="例如：实验室小助手" onChange={e => setDraft({ ...draft, name: e.target.value })} /></Labeled>
    <div className="cm-char-fields">
      <Labeled title="类型"><select className="sel" value={base.kind} onChange={e => prototype(e.target.value as Preset['kind'], base.gender)}>
        {sameIdentityType.map(kind => <option key={kind} value={kind}>{kinds[kind]}</option>)}
      </select></Labeled>
      <Labeled title="形象版本"><select className="sel" value={base.gender} onChange={e => prototype(base.kind, e.target.value as Preset['gender'])}>
        <option value="F">女版</option><option value="M">男版</option>
      </select></Labeled>
      <Labeled title="角色原型"><select className="sel" value={base.id}
        onChange={e => { const next = characterPreset(e.target.value)!; setDraft({ ...draft, baseId: next.id, accent: draft.accent === base.color ? next.color : draft.accent }); }}>
        {characterPresets.filter(item => item.kind === base.kind && item.gender === base.gender)
          .map(item => <option key={item.id} value={item.id}>{item.roleName}</option>)}
      </select></Labeled>
      <Labeled title="主题色"><input type="color" className="cm-char-color" value={draft.accent} onChange={e => setDraft({ ...draft, accent: e.target.value })} /></Labeled>
    </div>
    <div className="cm-char-art">
      {(['front', 'back'] as const).map(direction => {
        const label = direction === 'front' ? '正面' : '背面';
        const key = direction === 'front' ? 'frontImage' : 'backImage';
        return <div key={direction} className="cm-char-art-cell">
          <div className="cm-char-art-preview" style={accentStyle(draft.accent)}>
            <Figure kind={roleOf(base)} seed={draft.id} look={draft} size={74} direction={direction} />
            <span>{label}</span>
          </div>
          <label className="cm-char-import">
            <Upload size={14} />{pending[direction] ? '导入中…' : draft[key] ? '更换图片' : '导入图片'}
            <input type="file" aria-label={`导入${label}图片`} accept="image/jpeg,image/png,image/webp"
              disabled={pending[direction]} onChange={e => {
                const file = e.target.files?.[0]; e.target.value = '';
                if (file) void upload(direction, file);
              }} />
          </label>
          {draft[key] && <button type="button" className="cm-char-link" disabled={pending[direction]} aria-label={`移除${label}图片`}
            onClick={() => setDraft({ ...draft, [key]: undefined })}>恢复原型</button>}
        </div>;
      })}
    </div>
    <small className="cm-char-note">正面和背面均可使用原型或导入图片。支持 PNG、JPEG、静态 WebP，每张最多 6 MB。</small>
    {error && <p className="cm-char-error" role="alert">{error}</p>}
    <div className="cm-char-actions"><button type="button" className="btn btn-dark btn-sm" disabled={pending.front || pending.back} onClick={save}>保存角色</button>
      <button type="button" className="btn btn-light btn-sm" onClick={onCancel}>取消</button></div>
  </div>;
}

const presets: Entry[] = characterPresets.map(base => ({ id: base.id, name: base.roleName, base }));

function Picker({ u, kind, person, onApply, notifyLibraryChange }: Options & { u: Upstream; notifyLibraryChange: () => void }) {
  const currentLibrary = () => readCustomCharacters(u.S?.settings?.characterLibrary);
  const [library, setLibrary] = useState(currentLibrary);
  const [selected, setSelected] = useState(person.characterId || '');
  const [direction, setDirection] = useState<Direction>('front');
  const [manage, setManage] = useState(false);
  const [draft, setDraft] = useState<CustomCharacter>();
  const [deleting, setDeleting] = useState('');
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('');
  const [gender, setGender] = useState('');
  const [page, setPage] = useState(0);
  const [notice, setNotice] = useState('');
  const customEntries = libraryEntries(library);
  const selectedBase = characterPreset(selected);
  const picked = customEntries.find(entry => entry.id === selected) ?? (selectedBase && { name: selectedBase.roleName, base: selectedBase });
  const explicit = picked && roleOf(picked.base) === kind ? picked : undefined;
  const look = resolveCharacterLook({ ...person, characterId: explicit ? selected : '' }, kind, library);
  const automaticBase = look ? characterPreset(look.baseId) : undefined;
  const seed = kind === 'teacher' ? 'teacher-' + (person.gender || 'F') : person.id || person.name || 'student';
  const entries = (manage ? customEntries : [...customEntries, ...presets]).filter(entry => {
    const term = query.trim().toLowerCase();
    return (manage || roleOf(entry.base) === kind) && (!group || entry.base.kind === group) && (!gender || entry.base.gender === gender)
      && (!term || [entry.name, entry.base.label, entry.base.roleName, entry.base.key, kinds[entry.base.kind], genderName[entry.base.gender]].some(text => text.toLowerCase().includes(term)));
  });
  const safePage = Math.min(page, Math.max(0, Math.ceil(entries.length / pageSize) - 1));
  const shown = entries.slice(safePage * pageSize, (safePage + 1) * pageSize);
  const groups = (Object.keys(kinds) as Preset['kind'][]).filter(value => manage || (value === 'teacher') === (kind === 'teacher'));
  function setMode(isManage: boolean) {
    setManage(isManage); setDraft(undefined); setDeleting(''); setPage(0); setQuery(''); setGender(''); setGroup(''); setNotice('');
  }
  function apply(id: string) {
    setSelected(id);
    onApply(id);
  }
  function persist(next: CustomCharacter[]) {
    // Keep both attachment references when a second device has only received the role metadata so far.
    const previous = new Map<string, CustomCharacter>((Array.isArray(u.S.settings.characterLibrary) ? u.S.settings.characterLibrary : []).filter((item: CustomCharacter) => item && typeof item.id === 'string').map((item: CustomCharacter) => [item.id, item]));
    u.S.settings.characterLibrary = next.map(item => {
      const saved = { ...item };
      for (const side of ['frontImage', 'backImage'] as const) {
        const unloaded = previous.get(item.id)?.[side];
        if (!item[side] && attachmentIdFromUrl(unloaded)) saved[side] = unloaded;
      }
      return saved;
    });
    u.save(true);
    setLibrary(next);
    notifyLibraryChange();
  }
  function save(draft: CustomCharacter) {
    const latest = currentLibrary();
    const exists = latest.some(entry => entry.id === draft.id);
    if (!exists && library.some(entry => entry.id === draft.id)) return '角色已被移除，请返回角色库后重试。';
    if (!exists && latest.length >= maxCustomCharacters) return `角色库已满（${maxCustomCharacters} 个）。请先移除闲置角色。`;
    const next = readCustomCharacters(exists ? latest.map(entry => entry.id === draft.id ? draft : entry) : [draft, ...latest]);
    const saved = next.find(entry => entry.id === draft.id);
    if (!saved || saved.frontImage !== draft.frontImage || saved.backImage !== draft.backImage) return '无法保存角色，请检查图片后重试。';
    persist(next); setMode(true); setNotice(`已保存「${saved.name}」。`);
    return '';
  }
  function remove(id: string) {
    const teacher: CharacterPerson | undefined = u.S.settings.teacher;
    if (teacher?.characterId === id) delete teacher.characterId;
    for (const cls of u.S.classes ?? []) {
      for (const student of cls.students ?? []) if (student.characterId === id) delete student.characterId;
    }
    persist(currentLibrary().filter(entry => entry.id !== id));
    setDeleting(''); setNotice('已删除角色。');
    if (selected === id) apply('');
  }
  function create() {
    const base = automaticBase ?? characterPresets.find(item => roleOf(item) === kind)!;
    setDraft({ id: 'custom-' + crypto.randomUUID(), name: '', baseId: base.id, accent: base.color });
    setNotice('');
  }
  return <section className="cm-character-library" aria-label="课堂角色库">
    <div className="cm-char-current" style={accentStyle(look?.accent || automaticBase?.color || '#9e775b')}>
      <button type="button" className="cm-char-current-art" title={direction === 'front' ? '查看背面' : '查看正面'}
        aria-label={direction === 'front' ? '查看背面' : '查看正面'} onClick={() => setDirection(direction === 'front' ? 'back' : 'front')}>
        <Figure look={look} kind={kind} seed={seed} direction={direction} size={62} />
        <span>{direction === 'front' ? '正面' : '背面'} ↻</span>
      </button>
      <div className="cm-char-current-label"><small>当前形象</small>
        <strong>{explicit?.name || automaticBase?.roleName || (kind === 'teacher' ? '默认教师' : '普通学生')}</strong>
        <span>{explicit ? '手动选择' : '自动匹配'}{automaticBase ? ' · ' + genderName[automaticBase.gender] + '版' : ''}</span>
      </div>
      {explicit && <button type="button" className="cm-char-link" onClick={() => apply('')}>恢复自动匹配</button>}
    </div>
    <div className="cm-char-modes" role="group" aria-label="角色库">
      <button type="button" aria-pressed={!manage} onClick={() => setMode(false)}>选择形象</button>
      <button type="button" aria-pressed={manage} onClick={() => setMode(true)}>自定义角色</button>
    </div>
    {draft ? <CharacterEditor key={draft.id} initial={draft} existing={library.some(item => item.id === draft.id)} onCancel={() => setDraft(undefined)} onSave={save} /> : <>
      {manage && <div className="cm-char-line"><h4>我的角色 <small>{library.length}</small></h4>
        <button type="button" className="btn btn-dark btn-sm" onClick={create}><Plus size={14} />新建角色</button></div>}
      {(!manage || !!library.length) && <div className="cm-char-filters">
        <label className="cm-char-search"><Search size={15} /><input type="search" aria-label="搜索角色" placeholder="搜索学科、职务或名称"
          value={query} onChange={e => { setQuery(e.target.value); setPage(0); }} /></label>
        {groups.length > 1 && <select className="sel" aria-label="角色类型" value={group} onChange={e => { setGroup(e.target.value); setPage(0); }}>
          <option value="">全部类型</option>{groups.map(key => <option key={key} value={key}>{kinds[key]}</option>)}
        </select>}
        <select className="sel" aria-label="筛选形象版本" value={gender} onChange={e => { setGender(e.target.value); setPage(0); }}>
          <option value="">全部版本</option><option value="F">女版</option><option value="M">男版</option>
        </select>
      </div>}
      {!entries.length && <p className="cm-char-empty">{manage && !library.length ? '新建教师、课代表或班委角色后，可在对应的人物资料中选用。' : '没有找到匹配的角色。'}</p>}
      <div className="cm-char-grid">{shown.map(entry => {
        const isPicked = explicit && selected === entry.id;
        return <button key={entry.id} type="button" className="cm-char-card"
          aria-label={`${manage ? '编辑' : '选择'}${entry.name}（${genderName[entry.base.gender]}版）`}
          aria-pressed={manage ? undefined : !!isPicked}
          style={accentStyle(entry.custom?.accent || entry.base.color)}
          onClick={() => { if (manage) { setDeleting(''); setNotice(''); setDraft(entry.custom); } else apply(entry.id); }}>
          <span className="cm-char-card-art"><Figure kind={roleOf(entry.base)} size={52} look={entry.custom ?? { baseId: entry.id }} seed={seed} />
            {isPicked && !manage && <span className="cm-char-mark"><Check size={11} /></span>}
            {manage && <Pencil className="cm-char-edit-icon" size={13} />}
          </span>
          <strong>{entry.name}</strong><small>{kinds[entry.base.kind]} · {genderName[entry.base.gender]}版</small>
        </button>;
      })}</div>
      {entries.length > pageSize && <Pagination page={safePage} pageSize={pageSize} total={entries.length} unit="个角色" label="角色分页" onChange={setPage} />}
      {notice && <small className="cm-char-note" role="status">{notice}</small>}
    </>}
    {draft && library.some(item => item.id === draft.id) && <div className="cm-char-remove">
      {deleting === draft.id ? <>
        <p role="alert">删除「{draft.name}」后，使用它的人物将恢复自动匹配。</p>
        <button type="button" className="btn btn-sm btn-light" onClick={() => { setDraft(undefined); remove(draft.id); }}>确认删除</button>
        <button type="button" className="cm-char-link" onClick={() => setDeleting('')}>保留角色</button>
      </> : <button type="button" className="cm-char-link" onClick={() => setDeleting(draft.id)}>删除角色</button>}
    </div>}
  </section>;
}

export function mountCharacterPicker(u: Upstream, host: HTMLElement, options: Options) {
  const root = createRoot(host);
  const refresh = () => root.render(<Picker u={u} {...options} notifyLibraryChange={() => host.dispatchEvent(new Event('classmemo-characters-changed'))} />);
  refresh();
  return Object.assign(() => root.unmount(), { refresh });
}
