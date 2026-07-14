import { useEffect, useState } from "react";
import { openPath } from "@tauri-apps/plugin-opener";
import { open as openFileDialog, save as saveFileDialog } from "@tauri-apps/plugin-dialog";
import { cmd } from "../../../lib/ipc";
import type { DataPathsDto } from "../../../lib/ipc";
import ConfirmDialog from "../../../components/ConfirmDialog";

/**
 * 数据与隐私页(pixel-copy 自设计原型 `#st-data`)。
 *
 * 数据层已经落地:课堂记录——原始转写、AI 解析出的学情事件、待办、学生与
 * 班级档案——全部保存在这台电脑本地的一份 SQLite 数据库文件里
 * (`get_data_paths` 返回的 `db_path`,见 `src-tauri/src/lib.rs`),完全离线,
 * 不会上传到任何服务器。本页展示这条真实路径 + 另外两条既有路径(配置目录/
 * 本地模型目录),并提供三个数据管理动作,对应 `src-tauri/src/data.rs` 的
 * 三个命令:
 * - 导出备份:`VACUUM INTO` 产出一份独立快照文件(内部无碎片、事务一致)。
 * - 导入备份:先只读校验选中的文件确实是本应用的备份(缺业务表则拒绝,
 *   原文件与当前数据库都不受影响),校验通过后**热替换**正在使用的数据库
 *   连接——当次运行立即生效,不需要重启应用;但本页与其它页面(今日/
 *   待整理/学生/班级)各自在挂载时读一次数据、互不监听刷新事件,已经打开
 *   的其它页面要看到导入后的数据,需要切换一次页面(或重启应用)。
 * - 清空全部数据:删光全部业务表的行(学生/班级/事件/待办/别名/原始转写),
 *   schema 与设置/密钥/热词库等配置项不受影响;不可逆,点击前用
 *   `ConfirmDialog` 二次确认。
 */
export default function DataTab() {
  const [paths, setPaths] = useState<DataPathsDto | null>(null);
  const [toast, setToast] = useState("");
  const [busy, setBusy] = useState<"export" | "import" | "clear" | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    cmd
      .getDataPaths()
      .then(setPaths)
      .catch(() => {});
  }, []);

  function flash(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast(""), 3200);
  }

  async function openFolder(path: string | undefined, label: string) {
    if (!path) return;
    try {
      await openPath(path);
    } catch (e) {
      flash(`打开失败,${label}目录可能还不存在:${String(e)}`);
    }
  }

  async function handleExport() {
    let dest: string | null;
    try {
      dest = await saveFileDialog({
        title: "导出数据备份",
        defaultPath: "classmemo-backup.db",
        filters: [{ name: "SQLite 数据库", extensions: ["db"] }],
      });
    } catch {
      return;
    }
    if (!dest) return; // 用户取消。
    setBusy("export");
    try {
      await cmd.exportData(dest);
      flash("导出成功");
    } catch (e) {
      flash(`导出失败:${String(e)}`);
    } finally {
      setBusy(null);
    }
  }

  async function handleImport() {
    let src: string | null;
    try {
      src = await openFileDialog({
        title: "选择备份文件",
        multiple: false,
        filters: [{ name: "SQLite 数据库", extensions: ["db"] }],
      });
    } catch {
      return;
    }
    if (!src) return; // 用户取消。
    setBusy("import");
    try {
      await cmd.importData(src);
      flash("导入成功,已生效。如其它页面仍显示旧数据,切换一次页面或重启应用即可刷新");
    } catch (e) {
      flash(`导入失败:${String(e)}`);
    } finally {
      setBusy(null);
    }
  }

  async function handleClear() {
    setConfirmClear(false);
    setBusy("clear");
    try {
      await cmd.clearAllData();
      flash("已清空全部课堂记录数据");
    } catch (e) {
      flash(`清空失败:${String(e)}`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <p style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.8, maxWidth: 560, marginBottom: 4 }}>
        课堂记录——原始转写、AI 解析出的学情事件、待办、学生与班级档案——都保存在这台电脑本地的一份 SQLite
        数据库文件里,完全离线,不会上传到任何服务器。下面是真实的存放位置,以及导出备份、导入备份、清空数据三个操作。
      </p>

      <div className="sec-label" style={{ marginTop: 8 }}>
        存放位置
      </div>
      <div className="grp">
        <div className="row">
          <div className="rw-main">
            <div className="rw-lb">课堂记录数据库</div>
            <div className="rw-ds">
              学生 / 班级 / 事件 / 待办 / 原始转写全部落在这一个 SQLite 文件里 ·{" "}
              <span className="mono">{paths?.db_path ?? "加载中…"}</span>
            </div>
          </div>
          <button
            type="button"
            className="mini-btn"
            disabled={!paths}
            onClick={() => openFolder(paths?.config_dir, "数据库")}
          >
            打开所在文件夹
          </button>
        </div>
        <div className="row">
          <div className="rw-main">
            <div className="rw-lb">配置目录</div>
            <div className="rw-ds">
              主题/快捷键/引擎参数/热词库等设置,以及密钥(豆包与 AI 服务商的 Access Token / API Key)的落盘位置——
              密钥随 <span className="mono">config.json</span> 存于本地,macOS/Linux 下该文件权限为 0600(仅当前用户可读) ·{" "}
              <span className="mono">{paths?.config_dir ?? "加载中…"}</span>
            </div>
          </div>
          <button
            type="button"
            className="mini-btn"
            disabled={!paths}
            onClick={() => openFolder(paths?.config_dir, "配置")}
          >
            打开文件夹
          </button>
        </div>
        <div className="row">
          <div className="rw-main">
            <div className="rw-lb">本地模型目录</div>
            <div className="rw-ds">
              已下载的本地 ASR 模型 + VAD 文件 ·{" "}
              <span className="mono">{paths?.models_dir ?? "加载中…"}</span>
            </div>
          </div>
          <button
            type="button"
            className="mini-btn"
            disabled={!paths}
            onClick={() => openFolder(paths?.models_dir, "本地模型")}
          >
            打开文件夹
          </button>
        </div>
      </div>

      <div className="sec-label">备份</div>
      <div className="grp">
        <div className="row">
          <div className="rw-main">
            <div className="rw-lb">导出备份</div>
            <div className="rw-ds">把当前数据库导出成一份独立文件,可用于整机迁移或定期留档</div>
          </div>
          <button type="button" className="mini-btn" disabled={busy != null} onClick={handleExport}>
            {busy === "export" ? "导出中…" : "导出为文件…"}
          </button>
        </div>
        <div className="row">
          <div className="rw-main">
            <div className="rw-lb">导入备份</div>
            <div className="rw-ds">选择一份此前导出的备份文件,替换当前数据库(会先校验文件有效性)</div>
          </div>
          <button type="button" className="mini-btn" disabled={busy != null} onClick={handleImport}>
            {busy === "import" ? "导入中…" : "选择备份文件…"}
          </button>
        </div>
      </div>

      <div className="sec-label">危险区</div>
      <div
        className="hint-card"
        style={{ background: "var(--red-soft)", borderColor: "var(--red)", color: "var(--red)", marginBottom: 10 }}
      >
        清空后,全部学生、班级、事件、待办与原始转写记录将被<b>永久删除,无法恢复</b>;应用设置(主题/快捷键/密钥/
        热词库等)不受影响。操作前建议先导出一份备份。
      </div>
      <div className="grp">
        <div className="row">
          <div className="rw-main">
            <div className="rw-lb">清空全部数据</div>
            <div className="rw-ds">删除全部课堂记录,数据库文件本身保留,可继续正常使用</div>
          </div>
          <button
            type="button"
            className="mini-btn danger"
            disabled={busy != null || !paths}
            onClick={() => setConfirmClear(true)}
          >
            清空全部数据
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={confirmClear}
        title="清空全部课堂记录数据?"
        message="学生、班级、事件、待办、原始转写记录将被永久删除,不可恢复。清空前建议先导出一份备份。"
        confirmLabel="清空"
        danger
        onConfirm={handleClear}
        onCancel={() => setConfirmClear(false)}
      />

      {toast && (
        <div
          style={{
            position: "fixed",
            left: "50%",
            bottom: 28,
            transform: "translateX(-50%)",
            background: "var(--toast-bg)",
            color: "#F2F0E9",
            fontSize: 13,
            borderRadius: 10,
            padding: "10px 18px",
            zIndex: 60,
            maxWidth: 480,
            textAlign: "center",
            boxShadow: "0 6px 20px rgba(0,0,0,.2)",
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}
