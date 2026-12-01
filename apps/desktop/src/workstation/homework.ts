import {
  applyMarks,
  type Assignment,
  type DesktopBridge,
  type RosterStudent,
  type SyncStatus,
} from '@classmemo/shared';
import { installClassroomHomework } from './classroom-homework';
import { rosterControls } from './homework-roster';
import type { Upstream } from './runtime';
import './homework.css';

export function installHomework(u: Upstream, bridge: DesktopBridge, flush: () => Promise<void>) {
  const original = u.renderHwDetail;
  if (!original) return () => {};
  const disposeClassroomHomework = installClassroomHomework(u);
  let key = '',
    controls: ReturnType<typeof rosterControls> | undefined;
  function decorate() {
    const host = document.querySelector('#hwDetail .panel');
    const assignment = u.hwById(u.Hw.sel) as Assignment | undefined;
    if (!host || !assignment || !u.clsById(assignment.cid)) {
      key = '';
      controls = undefined;
      return;
    }
    const { cid, id } = assignment,
      classFilter = u.Hw.cid;
    const scope = JSON.stringify([cid, id, u.Hw.cid]);
    const current = () => {
      const hw = u.hwById(u.Hw.sel) as Assignment | undefined;
      return hw?.id === id && hw.cid === cid && u.UI.page === 'homework' && u.Hw.cid === classFilter ? hw : undefined;
    };
    const roster = () => (u.clsById(cid)?.students || []) as RosterStudent[];
    if (!controls || key !== scope) {
      key = scope;
      controls = rosterControls(
        () => ({ students: current() ? roster() : [], st: current()?.st || {} }),
        (changes) => {
          const hw = current();
          if (!hw) return [];
          const applied = applyMarks((hw.st ||= {}), roster(), changes);
          if (applied.length) {
            u.save(true);
            queueMicrotask(() => {
              if (current()) u.UI.go('homework');
            });
          }
          return applied;
        },
        (message) => u.UI.toast(message),
      );
    }
    controls.render();
    host.querySelector('.hw-grid')?.replaceWith(controls.root);
    host.querySelector('.hw-sum .muted')?.remove();
    host.querySelectorAll('[data-act="hw-rest-ok"],[data-act="hw-all"]').forEach((b) => b.remove());
    const deleteButton = host.querySelector('[data-act="hw-del"]');
    if (deleteButton?.parentElement) {
      deleteButton.parentElement.querySelector('span.muted')?.remove();
      const pairing = document.createElement('div');
      pairing.className = 'cm-hw-pair';
      const info = document.createElement('small'),
        syncInfo = document.createElement('small');
      const updateStatus = async () => {
        const [grant, cloud] = await Promise.allSettled([
          bridge.homeworkGrantStatus?.({ classId: cid, assignmentId: id }),
          bridge.request<SyncStatus>('sync.status'),
        ]);
        const status = grant.status === 'fulfilled' ? grant.value : undefined;
        info.textContent = status?.grants
          ? status.grants +
            ' 个课代表入口 · ' +
            (status.listening ? '局域网服务已开启' : '局域网服务暂未连接，正在重试')
          : '尚未授权此项作业。生成入口后，在教室电脑用 ClassMemo 打开。';
        const s = cloud.status === 'fulfilled' && cloud.value;
        syncInfo.textContent =
          s && s.enabled
            ? (s.status === 'error' ? '设备同步失败' : s.status === 'syncing' ? '设备同步中' : '已启用设备同步') +
              ' · ' +
              s.pending +
              ' 项待同步 · ' +
              s.conflicts +
              ' 项冲突' +
              (s.lastSyncedAt ? ' · 上次同步 ' + new Date(s.lastSyncedAt).toLocaleString() : '')
            : '手机查看需要在教师两端配置设备同步。';
      };
      for (const [mode, label] of [
        ['issue', '生成课代表登记入口'],
        ['revoke', '撤销课代表授权'],
      ] as const) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        b.onclick = async () => {
          b.disabled = true;
          try {
            await flush();
            if (!current()) return;
            if (!bridge.homeworkGrant) throw Error('此操作需要 ClassMemo 桌面客户端。');
            const result = await bridge.homeworkGrant(mode, { classId: cid, assignmentId: id });
            if (!result.cancelled) await updateStatus();
            if (!result.cancelled)
              u.UI.toast(
                mode === 'issue'
                  ? '把登记文件交给课代表，在安装 ClassMemo 的教室电脑双击打开。联网后会自动同步。'
                  : '本次作业的课代表入口已撤销。',
                7000,
              );
          } catch (e) {
            u.UI.toast(e instanceof Error ? e.message : String(e), 7000);
          } finally {
            b.disabled = false;
          }
        };
        pairing.append(b);
      }
      pairing.append(info, syncInfo);
      void updateStatus();
      deleteButton.parentElement.before(pairing);
    }
  }
  const filter = u.UI.act['hw-filter'];
  if (filter)
    u.UI.act['hw-filter'] = (...args: unknown[]) => {
      controls = undefined;
      return filter(...args);
    };
  u.renderHwDetail = (...args: unknown[]) => {
    original.apply(u, args);
    decorate();
  };
  return () => {
    disposeClassroomHomework();
    u.renderHwDetail = original;
    controls = undefined;
    if (filter) u.UI.act['hw-filter'] = filter;
  };
}
