import {
  applyMarks,
  type Assignment,
  type DesktopBridge,
  type RosterStudent,
  type SyncStatus,
} from '@classmemo/shared';
import { installClassroomHomework } from './classroom-homework';
import { installHomeworkCopy } from './homework-copy';
import { rosterControls } from './homework-roster';
import { homeworkSheet } from './homework-sheet';
import type { Upstream } from './runtime';
import './homework.css';

export function installHomework(u: Upstream, bridge: DesktopBridge, flush: () => Promise<void>) {
  const original = u.renderHwDetail;
  if (!original) return () => {};
  const copy = installHomeworkCopy(u);
  const disposeClassroomHomework = installClassroomHomework(u, copy.toolbar);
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
    host.querySelector('[data-act="hw-copy-miss"]')?.remove();
    const summary = host.querySelector('.hw-sum');
    if (summary) {
      const counts = document.createElement('div');
      counts.className = 'cm-hw-counts';
      counts.append(...summary.childNodes);
      summary.append(counts);
      summary.insertAdjacentHTML('beforeend', copy.toolbar(assignment));
    }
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
          : '纸质表可直接交给课代表。电子登记需要教室电脑安装 ClassMemo，并能连接教师电脑。';
        revoke.hidden = status?.grants === 0;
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
            : '';
      };
      const paper = document.createElement('button');
      paper.type = 'button';
      paper.textContent = '导出纸质登记表';
      paper.disabled = !roster().length;
      paper.onclick = async () => {
        if (!current()) return;
        paper.disabled = true;
        try {
          const className = u.clsById(cid).name;
          const title = Array.from(className + ' · ' + assignment.title).slice(0, 48).join('') + ' · 登记表';
          const result = await bridge.printDocument({ html: homeworkSheet(className, assignment, roster()), title, format: 'pdf' });
          if (!result.cancelled) u.UI.toast('登记表已导出，可打印交给课代表。');
        } catch (error) {
          u.UI.toast(error instanceof Error ? error.message : String(error));
        } finally { paper.disabled = !roster().length; }
      };
      pairing.append(paper);
      const revoke = document.createElement('button');
      revoke.hidden = true;
      for (const [mode, label] of [
        ['issue', '生成课代表登记入口'],
        ['revoke', '撤销课代表授权'],
      ] as const) {
        const b = mode === 'revoke' ? revoke : document.createElement('button');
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
                  ? '在装有 ClassMemo 的教室电脑打开登记文件。教师电脑运行且两台电脑能互访时，会传回登记。'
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
    copy.dispose();
    u.renderHwDetail = original;
    controls = undefined;
    if (filter) u.UI.act['hw-filter'] = filter;
  };
}
