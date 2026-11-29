// 「班级」右键菜单——ClassPage 头部班级切换器条目:改名 / 归档,
// 与该页头部已有的 ✏️ 改名按钮、"归档/取消归档" mini-btn 完全等效(右键只是
// 快捷入口,同 InboxPage 的重新解析/忽略按钮),不引入新的落库逻辑。归档是
// 可逆操作("取消归档"随时能翻回来),不需要 ConfirmDialog 二次确认——只有
// 删除这种不可逆操作才必须走确认。
import { useState } from "react";
import { cmd, type Class } from "../lib/ipc";
import { toast } from "./Toast";
import ContextMenu from "./ContextMenu";
import InputModal from "./InputModal";

export type ClassContextMenuProps = {
  cls: Class;
  /** 操作成功后调用,通常传该页现成的 `reloadClasses(cls.id)`。 */
  onChanged: () => void;
  children: React.ReactElement;
};

export default function ClassContextMenu({ cls, onChanged, children }: ClassContextMenuProps) {
  const [renaming, setRenaming] = useState(false);

  const submitRename = async (name: string) => {
    setRenaming(false);
    await cmd.updateClass(cls.id, name, cls.note).catch((e) => toast(`失败:${e}`, "error"));
    onChanged();
  };
  const toggleArchive = async () => {
    await cmd.archiveClass(cls.id, !cls.archived).catch((e) => toast(`失败:${e}`, "error"));
    onChanged();
  };

  return (
    <>
      <ContextMenu
        items={[
          { label: "改名", onSelect: () => setRenaming(true) },
          { label: cls.archived ? "取消归档" : "归档", onSelect: toggleArchive },
        ]}
      >
        {children}
      </ContextMenu>
      {renaming && (
        <InputModal
          title="修改班级名称"
          placeholder="班级名称"
          initialValue={cls.name}
          onSubmit={submitRename}
          onClose={() => setRenaming(false)}
        />
      )}
    </>
  );
}
