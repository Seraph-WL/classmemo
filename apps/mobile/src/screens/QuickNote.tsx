import { useSyncExternalStore } from "react";
import { Keyboard, Text, View } from "react-native";
import { Camera, Check, Mic, NotebookPen } from "lucide-react-native";
import { Button, ErrorNotice, Input, Sheet } from "../components/common";
import { useMobile } from "../ui/context";
import { useTheme } from "../ui/theme";

export function QuickNoteComposer({ onRecorded, onRecordAudio, onPhoto }: { onRecorded?: () => void; onRecordAudio?: () => void; onPhoto?: () => void }) {
  const { colors, ui } = useTheme();
  const cover = !!onRecordAudio;
  const { workspace, classId, classes, notify } = useMobile();
  const note = workspace.quickNote;
  const { draft, stored, saving, error } = useSyncExternalStore(note.subscribe, note.snapshot);
  const group = draft.text ? draft.classId : classId;
  const className = classes.find(item => item.id === group)?.data.name;
  async function save() {
    const record = await note.save();
    if (!record) return;
    Keyboard.dismiss();
    notify(group && !record.data.classId ? "已保存到本机。原班级已移除，可稍后关联。" : "已保存到本机课堂记录");
    onRecorded?.();
  }
  return <View style={cover ? { backgroundColor: colors.inkPanel, borderRadius: 18, paddingHorizontal: 18, paddingTop: 21, paddingBottom: 12, gap: 12 } : ui.stack}>
    {cover && <View style={[ui.row, {gap: 8}]}>
      <NotebookPen color={colors.panelMuted} size={19} strokeWidth={1.7}/>
      <Text style={[ui.heading, {color: colors.panelText, fontSize: 19}]}>随手记</Text>
    </View>}
    <Input
      accessibilityLabel="随手记正文"
      autoFocus={!!onRecorded}
      multiline
      style={{ minHeight: cover ? 85 : 132, maxHeight: 200, borderWidth: cover ? 0 : 1,
        borderRadius: cover ? 5 : 9, backgroundColor: colors.paper, color: colors.pen, paddingTop: 12 }}
      editable={!saving}
      placeholder="记下刚才发生的事…"
      placeholderTextColor={colors.pencil}
      value={draft.text}
      onChangeText={value => { void note.edit(value, classId || undefined); }}
    />
    {!!draft.text.trim() && <View style={[ui.row, ui.wrap]}>
      {(!cover || group !== classId) && <Text style={[ui.small, cover && {color: colors.panelMuted}]}>{className || (group ? "原班级" : "未分班")}</Text>}
      <Text style={[ui.small, cover && {color: colors.panelMuted}]}>{stored ? "草稿已存本机" : " "}</Text>
    </View>}
    <View style={[ui.row, ui.wrap, {gap: 5}]}>
      {onRecordAudio && <Button label="课堂录音" icon={Mic} tone="onPanel" onPress={onRecordAudio} style={{minHeight: 48}}>录音</Button>}
      {onPhoto && <Button label="照片记录" icon={Camera} tone="onPanel" onPress={onPhoto} style={{minHeight: 48}}>拍照</Button>}
      {cover && <View style={ui.grow}/>}
      <Button icon={Check} tone={cover ? "amber" : "primary"} disabled={!draft.text.trim()}
        busy={saving} onPress={() => void save()} style={{minHeight: 48, minWidth: 86}}>记下</Button>
    </View>
    <ErrorNotice error={error} />
  </View>;
}

export function QuickNoteSheet() {
  const app = useMobile();
  const note = app.workspace.quickNote;
  const { saving } = useSyncExternalStore(note.subscribe, note.snapshot);
  return <Sheet title="随手记" onClose={app.close} busy={saving}><QuickNoteComposer onRecorded={app.close} /></Sheet>;
}
