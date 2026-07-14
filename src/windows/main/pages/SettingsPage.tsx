import { useState, type ComponentType } from "react";
import GeneralTab from "../settings/GeneralTab";
import PermissionsTab from "../settings/PermissionsTab";
import ShortcutsTab from "../settings/ShortcutsTab";
import AsrTab from "../settings/AsrTab";
import LlmTab from "../settings/LlmTab";
import HotwordsTab from "../settings/HotwordsTab";
import DataTab from "../settings/DataTab";

type TabId = "general" | "permissions" | "shortcuts" | "asr" | "llm" | "hotwords" | "data";

/** 设置 tab 注册表:id 对齐 Rust/plan 里将来的 `save_settings(patch)` 分区。 */
const TABS: { id: TabId; label: string; Component: ComponentType }[] = [
  { id: "general", label: "通用", Component: GeneralTab },
  { id: "permissions", label: "系统权限", Component: PermissionsTab },
  { id: "shortcuts", label: "快捷键", Component: ShortcutsTab },
  { id: "asr", label: "语音识别", Component: AsrTab },
  { id: "llm", label: "AI 模型", Component: LlmTab },
  { id: "hotwords", label: "热词库", Component: HotwordsTab },
  { id: "data", label: "数据与隐私", Component: DataTab },
];

export default function SettingsPage() {
  const [active, setActive] = useState<TabId>("general");
  const ActiveTab = TABS.find((t) => t.id === active)?.Component ?? GeneralTab;

  return (
    <div>
      <div className="ph">
        <div>
          <h2>设置</h2>
        </div>
      </div>
      <div className="set-tabs">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`set-tab${active === t.id ? " on" : ""}`}
            onClick={() => setActive(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="set-pane" key={active}>
        <ActiveTab />
      </div>
    </div>
  );
}
