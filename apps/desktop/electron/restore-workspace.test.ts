// @vitest-environment node
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { MessageBoxOptions } from 'electron';
import { activeWorkspace, restoreWorkspace } from './restore-workspace';

const roots: string[] = [];
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'cm-test-restore-'));
  roots.push(root);
  const check = vi.fn(async () => {});
  const confirm = vi.fn(async (_options: MessageBoxOptions) => true);
  const restart = vi.fn();
  const lock = vi.fn();
  const backup = vi.fn(async (_path: string) => {});
  const worker = {
    async request<T>(method: string, params: Record<string, unknown> = {}) {
      if (method === 'internal.stageRestore') {
        const stage = String(params.destination);
        mkdirSync(stage);
        writeFileSync(join(stage, 'classmemo.sqlite'), 'fixture');
        return { createdAt:'2026-12-15T00:00:00Z', attachments:3, counts:{ class:1, student:2, record:4 } } as T;
      }
      expect(method).toBe('workspace.backup');
      await backup(String(params.path));
      return {} as T;
    },
  };
  const run = () => restoreWorkspace('/selected', { worker, root, confirm, lock, restart, check });
  return { root, run, check, confirm, restart, lock, backup };
}

it.each([0, 1])('removes the staged copy when cancelling prompt %i and leaves the original untouched', async index => {
  const { run, root, confirm, backup, restart, lock } = fixture();
  if (index === 1) confirm.mockResolvedValueOnce(true);
  confirm.mockResolvedValueOnce(false);
  expect(await run()).toEqual({ cancelled: true });
  expect(readdirSync(root)).toEqual([]);
  expect(backup).not.toHaveBeenCalled();
  expect(lock).not.toHaveBeenCalled();
  expect(restart).not.toHaveBeenCalled();
});

it('checks both sides of the rollback snapshot, switches only after confirmation, and retains previous workspaces', async () => {
  const { run, root, confirm, backup, check, restart } = fixture();
  expect(activeWorkspace(root).dataDir).toBe(root);
  backup.mockImplementationOnce(async () => {
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(activeWorkspace(root).dataDir).toBe(root);
  });
  await run();
  const previous = activeWorkspace(root);
  expect(previous.rollback).toBe(backup.mock.calls[0][0]);
  expect(confirm.mock.calls[0][0].detail).toContain('1 个班级 · 2 名学生 · 4 条课堂记录 · 3 个附件');
  expect(confirm.mock.calls[1][0].detail).toContain(previous.rollback);
  for (const [options] of confirm.mock.calls) expect(options).toMatchObject({ defaultId:0, cancelId:0 });
  expect(check).toHaveBeenCalledTimes(2);
  expect(restart).toHaveBeenCalledTimes(1);
  await run();
  expect(activeWorkspace(root).dataDir).not.toBe(previous.dataDir);
  expect(readdirSync(previous.dataDir)).toContain('classmemo.sqlite');
});

it.each(['busy', 'disk', 'dirty', 'restart'])('never switches on %s failure and unlocks the current workspace', async stage => {
  const { run, root, backup, check, restart, lock } = fixture();
  await run();
  const before = activeWorkspace(root);
  if (stage === 'busy') check.mockRejectedValueOnce(Error('busy'));
  if (stage === 'disk') backup.mockRejectedValueOnce(Error('disk'));
  if (stage === 'dirty') check.mockResolvedValueOnce().mockRejectedValueOnce(Error('dirty'));
  if (stage === 'restart') restart.mockImplementationOnce(() => { throw Error('restart'); });
  await expect(run()).rejects.toThrow(stage);
  expect(lock).toHaveBeenLastCalledWith(false);
  expect(activeWorkspace(root)).toEqual(before);
  expect(readdirSync(root).filter(name => name.startsWith('restored-'))).toHaveLength(1);
});

it('does not follow arbitrary paths or silently start an empty workspace for a bad marker', () => {
  const { root } = fixture();
  writeFileSync(join(root, 'active-workspace'), '../elsewhere');
  expect(() => activeWorkspace(root)).toThrow(/标记无效/);
  writeFileSync(join(root, 'active-workspace'), '01234567-0000-0000-0000-000000000000');
  expect(() => activeWorkspace(root)).toThrow(/不完整/);
});
