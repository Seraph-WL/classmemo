import { useSyncExternalStore } from "react";
import { Keyboard, Text, View } from "react-native";
import { Check, Mic } from "lucide-react-native";
import { Button, ErrorNotice, Input, Sheet } from "../components/common";
import { useMobile } from "../ui/context";
import { useTheme } from "../ui/theme";

export function QuickNoteComposer({ onRecorded, onRecordAudio }: { onRecorded?: () => void; onRecordAudio?: () => void }) {
  const { ui } = useTheme();
  const { workspace, classId, classes, notify } = useMobile();
  const note = workspace.quickNote;
  const { draft, saving, error } = useSyncExternalStore(note.subscribe, note.snapshot);
  const group = draft.text ? draft.classId : classId;
  const className = classes.find(item => item.id === group)?.data.name;
  async function save() {
    const record = await note.save();
    if (!record) return;
    Keyboard.dismiss();
    notify(group && !record.data.classId ? "已记下。原班级已移除，可稍后在记录中关联。" : "已记入课堂记录");
    onRecorded?.();
  }
  return <View style={ui.stack}>
    <Input
      accessibilityLabel="随手记正文"
      autoFocus={!!onRecorded}
      multiline
      style={{ minHeight: 76, maxHeight: 180 }}
      editable={!saving}
      placeholder="写下刚才发生的事…"
      value={draft.text}
      onChangeText={value => { void note.edit(value, classId || undefined); }}
    />
    <View style={[ui.row, ui.wrap, ui.between]}>
      {onRecordAudio && <Button icon={Mic} onPress={onRecordAudio}>课堂录音</Button>}
      {draft.text.trim() ? <Text style={[ui.small, { flexShrink: 1 }]} numberOfLines={2}>{className || (group ? "原班级" : "未分班")}</Text> : null}
      {draft.text.trim() ? <Button icon={Check} tone="primary" busy={saving} onPress={() => void save()}>记下</Button> : null}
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
