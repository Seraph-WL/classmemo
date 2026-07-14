import { useEffect, useState, type ReactNode } from "react";
import { cmd, onEvent } from "../../lib/ipc";
import { applyTheme } from "../../lib/theme";
import TodayPage from "./pages/TodayPage";
import ClassPage from "./pages/ClassPage";
import StudentsPage from "./pages/StudentsPage";
import StudentProfile from "./pages/StudentProfile";
import InboxPage from "./pages/InboxPage";
import SearchPage from "./pages/SearchPage";
import SettingsPage from "./pages/SettingsPage";
import ToastHost from "../../components/Toast";
import "../main.css";

type NavId = "today" | "class" | "students" | "inbox" | "search" | "settings";
type ThemeMode = "light" | "dark" | "auto";

function isThemeMode(v: string): v is ThemeMode {
  return v === "light" || v === "dark" || v === "auto";
}

function isNavId(v: string): v is NavId {
  return (
    v === "today" ||
    v === "class" ||
    v === "students" ||
    v === "inbox" ||
    v === "search" ||
    v === "settings"
  );
}

// SVG paths lifted verbatim from the design prototype's
// .nav-item icons (今日/班级/学生/待整理/搜索/设置) so the shell nav matches
// the prototype's six-item order.
const NAV_ITEMS: { id: NavId; label: string; icon: ReactNode }[] = [
  {
    id: "today",
    label: "今日",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
        <rect x="3" y="4" width="18" height="17" rx="3" />
        <path d="M3 9h18M8 2v4M16 2v4" />
      </svg>
    ),
  },
  {
    id: "class",
    label: "班级",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
        <path d="M3 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2" />
        <circle cx="9" cy="7" r="3" />
        <path d="M17 11a3 3 0 1 0 0-6M21 21v-2a4 4 0 0 0-3-3.87" />
      </svg>
    ),
  },
  {
    id: "students",
    label: "学生",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21v-1a6 6 0 0 1 12 0v1" />
      </svg>
    ),
  },
  {
    id: "inbox",
    label: "待整理",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
        <path d="M22 12h-6l-2 3h-4l-2-3H2" />
        <path d="M5 4h14l3 8v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z" />
      </svg>
    ),
  },
  {
    id: "search",
    label: "搜索",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
        <circle cx="11" cy="11" r="7" />
        <path d="m21 21-4.3-4.3" />
      </svg>
    ),
  },
  {
    id: "settings",
    label: "设置",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </svg>
    ),
  },
];

// SVG paths lifted verbatim from workbench.html's .theme-seg buttons
// (浅色/深色/跟随系统).
const THEME_SEGS: { id: ThemeMode; label: string; icon: ReactNode }[] = [
  {
    id: "light",
    label: "浅色",
    icon: (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </svg>
    ),
  },
  {
    id: "dark",
    label: "深色",
    icon: (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
        <path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z" />
      </svg>
    ),
  },
  {
    id: "auto",
    label: "跟随系统",
    icon: (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
        <rect x="2" y="4" width="20" height="13" rx="2" />
        <path d="M8 21h8M12 17v4" />
      </svg>
    ),
  },
];

/**
 * 主窗口工作台外壳:左导航(今日/班级/学生/待整理/搜索/设置,六项)+
 * 内容区(含学生档案路由)+ 顶部品牌/主题三档。
 * 真正的 OS 标题栏仍在(主窗口未设 decorations:false),shell-topbar 只是
 * 内容区顶部的一条工具条,主题开关放在它右侧("top-right of the
 * shell"那个选项)——这部分与已验收实现保持不变。
 */
export default function Shell() {
  const [nav, setNav] = useState<NavId>("today");
  const [profileId, setProfileId] = useState<number | null>(null);
  const [theme, setThemeState] = useState<ThemeMode>("auto");

  useEffect(() => {
    cmd.getConfig().then((c) => {
      if (isThemeMode(c.theme)) setThemeState(c.theme);
    });
    const sub = onEvent<{ theme: string }>("theme:changed", (p) => {
      if (isThemeMode(p.theme)) setThemeState(p.theme);
    });
    return () => {
      sub.then((un) => un());
    };
  }, []);

  // "打开今日待办"全局快捷键的落地点:hotkey::listener::dispatch_open_today
  // show + focus 本窗口后广播这个事件,主窗口没有独立路由,靠事件驱动切页。
  useEffect(() => {
    const sub = onEvent<{ page: string }>("nav:goto", (p) => {
      if (isNavId(p.page)) {
        setNav(p.page);
        setProfileId(null);
      }
    });
    return () => {
      sub.then((un) => un());
    };
  }, []);

  const handleSetTheme = (mode: ThemeMode) => {
    // 立即生效,不等待 set_theme 的后端往返。
    applyTheme(mode);
    setThemeState(mode);
    cmd.setTheme(mode).catch(() => {});
  };

  const openStudent = (id: number) => setProfileId(id);

  return (
    <div className="shell-root">
      {/* titleBarStyle:Overlay + hiddenTitle —— webview 内容铺满整窗(含标题栏
          区域),交通灯浮在左上。这条 `--surface-2` 薄带填充标题栏区域,让它显示
          app 的主题色(而非透明标题栏露出的 NSWindow 系统黑/白底),深浅主题下与
          头部一致;并把品牌行往下推、避开交通灯,品牌回到左对齐原位。Overlay 不
          额外占位,标题带(28)+顶栏(42)=原来的 70px。整条 + 顶栏 + 品牌标
          data-tauri-drag-region 作拖拽区;主题切换按钮是独立子元素,点击不拖拽。 */}
      <div className="shell-titlebar" data-tauri-drag-region />
      <div className="shell-topbar" data-tauri-drag-region>
        <span className="shell-brand" data-tauri-drag-region>学情速记</span>
        <div className="theme-seg">
          {THEME_SEGS.map((s) => (
            <button
              key={s.id}
              type="button"
              title={s.label}
              className={theme === s.id ? "on" : ""}
              onClick={() => handleSetTheme(s.id)}
            >
              {s.icon}
            </button>
          ))}
        </div>
      </div>
      <div className="layout">
        <nav className="side">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-item${nav === item.id ? " on" : ""}`}
              onClick={() => {
                setNav(item.id);
                setProfileId(null);
              }}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
          <div className="side-foot">
            本地模式 · 数据仅存本机
            <br />
            <span style={{ fontFamily: "var(--mono)", fontSize: 10 }}>v0.1.0</span>
          </div>
        </nav>
        <main className="content">
          {profileId != null ? (
            <StudentProfile studentId={profileId} onBack={() => setProfileId(null)} onOpenStudent={openStudent} />
          ) : nav === "today" ? (
            <TodayPage onOpenStudent={openStudent} />
          ) : nav === "class" ? (
            <ClassPage onOpenStudent={openStudent} />
          ) : nav === "students" ? (
            <StudentsPage onOpenStudent={openStudent} />
          ) : nav === "inbox" ? (
            <InboxPage onOpenStudent={openStudent} />
          ) : nav === "search" ? (
            <SearchPage onOpenStudent={openStudent} />
          ) : (
            <SettingsPage />
          )}
        </main>
      </div>
      <ToastHost />
    </div>
  );
}
