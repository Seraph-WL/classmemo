// @vitest-environment node
import { entitiesToWorkbench, workbenchToEntities } from '@classmemo/shared';
import { expect, it, vi } from 'vitest';
import { cornerFiles, importCornerFiles, removeCornerFile, restoreCornerFile } from './corner-files';

const pick = vi.hoisted(() => vi.fn());
vi.mock('../api', () => ({ bridge: () => ({ pickCornerFiles: pick }) }));

const original = { id: 'file-a', name: '岳阳楼记.TXT', sha256: 'a'.repeat(64), size: 88 };
const other = { id: 'file-b', name: '英语朗读.M4A', sha256: 'b'.repeat(64), size: 90 };
function fixture() {
  const classes = ['a', 'b'].map(id => ({ id, name: id + '班', students: [] }));
  return { S: { classes }, clsById: (id: string) => classes.find(c => c.id === id),
    save: vi.fn(), classmemoWorkbench: { flush: vi.fn(async () => {}) } };
}

it('keeps offline originals scoped to their class and shelf across a native entity round trip', async () => {
  const u = fixture();
  pick.mockResolvedValueOnce({ files: [original, { ...original, id: 'same-bytes' }, other], issues: ['教材：未能读取'] });
  const result = await importCornerFiles(u, 'a', 'reading');
  expect(result.added.map(f => f.kind)).toEqual(['text', 'audio']);
  expect(result.duplicates).toBe(1);
  expect(result.issues).toEqual(['教材：未能读取']);
  pick.mockResolvedValue({ files: [original], issues: [] });
  await importCornerFiles(u, 'a', 'english');
  await importCornerFiles(u, 'b', 'reading');
  await removeCornerFile(u, 'a', 'reading', original.id);
  expect(cornerFiles(u, 'a', 'reading').map(f => f.id)).toEqual([other.id]);
  expect(cornerFiles(u, 'a', 'english')).toEqual([result.added[0]]);
  expect(cornerFiles(u, 'b', 'reading')).toEqual([result.added[0]]);
  await restoreCornerFile(u, 'a', 'reading', result.added[0]);
  const rows = [...(await workbenchToEntities(u.S, {}, [])).values()].map(row => ({ ...row, revision: 1, updatedAt: '2026-12-02' }));
  const reloaded = entitiesToWorkbench({}, rows);
  expect(reloaded.classes[0].cmCornerFiles.reading).toEqual(result.added);
  expect(reloaded.classes[0].cmCornerFiles.english).toEqual([result.added[0]]);
});

it('handles cancellation, failed persistence, and removal of the target class during import', async () => {
  const u = fixture();
  pick.mockResolvedValueOnce({ files: [], issues: [] });
  expect(await importCornerFiles(u, 'a', 'reading')).toEqual({ added: [], duplicates: 0, issues: [] });
  expect(u.save).not.toHaveBeenCalled();
  pick.mockResolvedValue({ files: [original], issues: [] });
  u.classmemoWorkbench.flush.mockRejectedValueOnce(Error('disk full'));
  await expect(importCornerFiles(u, 'a', 'reading')).rejects.toThrow('disk full');
  expect(cornerFiles(u, 'a', 'reading')).toEqual([]);
  expect((await importCornerFiles(u, 'a', 'reading')).added).toHaveLength(1);
  const next = importCornerFiles(u, 'a', 'english');
  u.S.classes.shift();
  await expect(next).rejects.toThrow('班级已移除');
  expect(cornerFiles(u, 'b', 'english')).toEqual([]);
});
