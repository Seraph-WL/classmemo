import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { MessageBoxOptions } from 'electron';
import type { WorkerClient } from './worker-client';

interface Preview {
  createdAt: string;
  attachments: number;
  counts: { class: number; student: number; record: number };
}

const marker = 'active-workspace';
function paths(root: string, id: string) {
  return { dataDir: join(root, 'restored-' + id), rollback: join(root, 'Before-restore-' + id) };
}

// The original workspace stays in place, including its private settings. Only a
// local UUID, never a path supplied by an imported backup, selects the new one.
export function activeWorkspace(root: string) {
  const file = join(root, marker);
  const meta = lstatSync(file, { throwIfNoEntry: false });
  if (!meta) return { dataDir: root, rollback: undefined, id: undefined };
  const id = meta.isFile() && meta.size === 36 ? readFileSync(file, 'utf8') : '';
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) throw Error('工作空间标记无效，请保留原目录并检查 active-workspace。');
  const { dataDir, rollback } = paths(root, id);
  if (!lstatSync(dataDir, { throwIfNoEntry: false })?.isDirectory() ||
      !lstatSync(join(dataDir, 'classmemo.sqlite'), { throwIfNoEntry: false })?.isFile()) {
    throw Error('恢复后的工作空间已移动或不完整。请检查 ' + dataDir + '，恢复前的备份保留在 ' + rollback);
  }
  return { dataDir, rollback, id };
}

function activate(root: string, id: string | undefined) {
  const file = join(root, marker);
  if (!id) { rmSync(file); return; }
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, id, { flag: 'wx', mode: 0o600, flush: true });
    renameSync(temp, file);
  } finally { rmSync(temp, { force: true }); }
}

type Options = {
  root: string;
  worker: Pick<WorkerClient, 'request'>;
  confirm: (options: MessageBoxOptions) => Promise<boolean>;
  lock: (locked: boolean) => void;
  check: () => Promise<void>;
  restart: () => void;
};

export async function restoreWorkspace(source: string, options: Options) {
  const { root, worker, confirm, check, lock, restart } = options;
  const previous = activeWorkspace(root);
  const id = randomUUID();
  const { dataDir, rollback } = paths(root, id);
  const preview = await worker.request<Preview>('internal.stageRestore', { path: source, destination: dataDir }, 1_800_000);
  let active = false;
  let locked = false;
  try {
    const counts = preview.counts;
    const date = new Date(preview.createdAt).toLocaleString('zh-CN');
    const safeDefaults = { defaultId: 0, cancelId: 0, noLink: true };
    if (!await confirm({
      ...safeDefaults, type: 'question', message: '核对完整备份',
      detail: [source, '创建于 ' + date,
        `${counts.class} 个班级 · ${counts.student} 名学生 · ${counts.record} 条课堂记录 · ${preview.attachments} 个附件`,
        '数据库和附件已通过校验。恢复会切换整个工作空间，当前数据不会与备份合并。'].join('\n\n'),
      buttons: ['取消', '继续恢复'],
    })) return { cancelled: true };
    if (!await confirm({
      ...safeDefaults, type: 'warning', message: '确认恢复并重启 ClassMemo？',
      detail: ['当前数据会先自动备份。要撤销恢复，请再次选择“恢复完整备份”，打开下方文件夹。', rollback,
        '恢复后自动同步关闭。模型、同步和设备授权需要重新配置。'].join('\n\n'),
      buttons: ['取消', '恢复并重启'],
    })) return { cancelled: true };
    lock(true);
    locked = true;
    await check();
    await worker.request('workspace.backup', { path: rollback }, 1_800_000).catch(error => {
      throw Error('恢复前的自动备份失败，当前工作空间未切换。' + error.message);
    });
    await check();
    // No await between the final dirty check, the atomic switch and quitting.
    activate(root, id);
    active = true;
    try { restart(); }
    catch (error) {
      activate(root, previous.id);
      active = false;
      throw error;
    }
    return { cancelled: false };
  } finally {
    if (!active) {
      if (locked) lock(false);
      await rm(dataDir, { recursive: true, force: true });
    }
  }
}
