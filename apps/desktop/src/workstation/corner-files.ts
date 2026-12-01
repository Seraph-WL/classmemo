import { cornerFileFormat, type CornerFileFormat } from '@classmemo/shared';
import { bridge } from '../api';
import type { Upstream } from './runtime';

export type CornerKind = 'reading' | 'english';
export interface CornerFile {
  id: string;
  name: string;
  sha256: string;
  kind: CornerFileFormat;
  size: number;
}
type Classroom = { cmCornerFiles?: Partial<Record<CornerKind, CornerFile[]>> };

function validFile(file: unknown): file is CornerFile {
  if (!file || typeof file !== 'object') return false;
  const item = file as Partial<CornerFile>;
  return typeof item.id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(item.id) &&
    typeof item.sha256 === 'string' && /^[0-9a-f]{64}$/.test(item.sha256) &&
    typeof item.name === 'string' && !!item.kind && item.kind === cornerFileFormat(item.name) &&
    typeof item.size === 'number' && Number.isSafeInteger(item.size) && item.size >= 0;
}

function shelf(cls: Classroom | null, corner: CornerKind): CornerFile[] {
  const entries = cls?.cmCornerFiles?.[corner];
  return Array.isArray(entries) ? entries.filter(validFile) : [];
}

export function cornerFiles(u: Upstream, classId: string, corner: CornerKind): CornerFile[] {
  return shelf(u.clsById(classId), corner);
}

const pending = new WeakMap<Upstream, Promise<void>>();
function updateShelf(u: Upstream, classId: string, corner: CornerKind, edit: (entries: CornerFile[]) => CornerFile[] | undefined) {
  // Resolve the class again once the picker and any previous save have finished.
  const task = (pending.get(u) || Promise.resolve()).then(async () => {
    const cls: Classroom | null = u.clsById(classId);
    if (!cls) throw Error('这个班级已移除，请重新选择班级。');
    const next = edit(shelf(cls, corner));
    if (!next) return;
    const before = cls.cmCornerFiles;
    cls.cmCornerFiles = { ...before, [corner]: next };
    try {
      u.save(true);
      await u.classmemoWorkbench.flush();
    } catch (error) {
      cls.cmCornerFiles = before;
      u.save();
      throw error;
    }
  });
  pending.set(u, task.catch(() => {}));
  return task;
}

export async function importCornerFiles(u: Upstream, classId: string, corner: CornerKind) {
  const pick = bridge().pickCornerFiles;
  if (!pick) throw Error('当前版本无法选择资料文件。');
  const batch = await pick();
  const issues = [...batch.issues];
  const added: CornerFile[] = [];
  let duplicates = 0;
  if (batch.files.length) await updateShelf(u, classId, corner, entries => {
    const hashes = new Set(entries.map(file => file.sha256));
    for (const { id, name, sha256, size } of batch.files) {
      const file = { id, name, sha256, size, kind: cornerFileFormat(name) };
      if (!validFile(file)) { issues.push(name + '：资料信息无效'); continue; }
      if (hashes.has(sha256)) { duplicates++; continue; }
      hashes.add(sha256);
      added.push(file);
    }
    return added.length ? [...added, ...entries] : undefined;
  });
  return { added, duplicates, issues };
}

export function removeCornerFile(u: Upstream, classId: string, corner: CornerKind, id: string) {
  return updateShelf(u, classId, corner, entries => entries.some(file => file.id === id)
    ? entries.filter(file => file.id !== id) : undefined);
}

export function restoreCornerFile(u: Upstream, classId: string, corner: CornerKind, file: CornerFile) {
  return updateShelf(u, classId, corner, entries => validFile(file) && !entries.some(entry => entry.sha256 === file.sha256)
    ? [file, ...entries] : undefined);
}

export async function readCornerText(file: CornerFile): Promise<string> {
  const read = bridge().readCornerText;
  if (!read || file.kind !== 'text') throw Error('无法预览此文字原件。');
  return read(file.id);
}
