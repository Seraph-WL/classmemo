import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Text, View } from "react-native";
import type { Entity, RecordData } from "@classmemo/shared";
import { Button, IconButton, Sheet } from "../components/common";
import { X } from "lucide-react-native";
import { photoQueue } from "../native/photo-queue";
import { useMobile } from "../ui/context";
import { useTheme } from "../ui/theme";
import { receiveSharedPhotos } from "../ui/sharedPhotos";
import { RecordEditor } from "./Records";

function ReceivedList({records}: {records: Entity<RecordData>[]}) {
  const app = useMobile();
  return <Sheet title="刚收下的照片" onClose={app.close}>{records.map(row =>
    <Button key={row.id} onPress={() => app.open(<RecordEditor original={row} />)}>{row.data.title || "相册照片"}</Button>
  )}</Sheet>;
}

export function IncomingPhotos() {
  const {workspace, open} = useMobile();
  const {ui} = useTheme();
  const [records, setRecords] = useState<Entity<RecordData>[]>([]);
  const [remaining, setRemaining] = useState(0);
  const [queueUnavailable, setQueueUnavailable] = useState(false);
  const running = useRef(false), again = useRef(false);
  const receive = useCallback(async () => {
    if (!photoQueue) return;
    if (running.current) { again.current = true; return; }
    running.current = true;
    try {
      do {
        again.current = false;
        const batch = await receiveSharedPhotos(workspace, photoQueue);
        if (batch.records.length) setRecords(items => [...items, ...batch.records]);
        setRemaining(batch.failed);
        setQueueUnavailable(false);
      } while (again.current);
    } catch { setQueueUnavailable(true); }
    finally { running.current = false; }
  }, [workspace]);
  useEffect(() => {
    if (!photoQueue) return;
    void receive();
    const sub = AppState.addEventListener("change", state => { if (state === "active") void receive(); });
    return () => sub.remove();
  }, [receive]);
  const needsRetry = remaining > 0 || queueUnavailable;
  if (!records.length && !needsRetry) return null;
  const message = queueUnavailable
    ? "暂时无法读取待保存的照片，请重试。"
    : remaining > 0
      ? `已保存 ${records.length} 张，另有 ${remaining} 张待重试。原图已保留，无需重新分享。`
      : `已收下 ${records.length} 张照片，保存在课堂记录。`;
  return <View style={[ui.row, ui.wrap, {paddingHorizontal: 12}]} accessibilityLiveRegion="polite">
    <Text style={[ui.small, ui.grow]}>{message}</Text>
    {needsRetry && <Button small onPress={receive}>重试</Button>}
    {!!records.length && <Button small onPress={() => {
      open(records.length === 1 ? <RecordEditor original={records[0]} /> : <ReceivedList records={records} />);
      if (!needsRetry) setRecords([]);
    }}>查看</Button>}
    {!needsRetry && <IconButton icon={X} label="收起照片提示" onPress={() => setRecords([])} />}
  </View>;
}
