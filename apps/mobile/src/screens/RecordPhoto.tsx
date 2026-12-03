import { useState } from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useMotionEnabled } from "../ui/Motion";
import { Camera, Images, RefreshCw } from "lucide-react-native";
import * as ImagePicker from "expo-image-picker";
import { randomUUID } from "expo-crypto";
import { Button, ErrorNotice } from "../components/common";
import { useCapturePermission } from "../ui/capture-permission";
import { useMobile, useOperation } from "../ui/context";
import { saveRecordPhoto, type RecordPhoto } from "../ui/sharedPhotos";
import { useTheme } from "../ui/theme";

export function RecordPhotoSheet({onClose}: {onClose: () => void}) {
  const app = useMobile();
  const { colors, ui } = useTheme();
  const insets = useSafeAreaInsets();
  const motion = useMotionEnabled();
  const [discard, setDiscard] = useState(false);
  const camera = useCapturePermission("相机", ImagePicker.getCameraPermissionsAsync, ImagePicker.requestCameraPermissionsAsync);
  const op = useOperation();
  const [scope] = useState(app.classId);
  const [pending, setPending] = useState<RecordPhoto>();
  function close() {
    if (op.busy) return;
    if (pending) setDiscard(true);
    else onClose();
  }
  async function capture(source: "camera" | "album" | "retry") {
    const saved = await op.run(async () => {
      let photo = pending;
      if (source !== "retry") {
        if (source === "camera" && !(await camera.allow())) return;
        const pick = source === "camera" ? ImagePicker.launchCameraAsync : ImagePicker.launchImageLibraryAsync;
        const result = await pick({ mediaTypes: ["images"], allowsEditing: false, quality: 1 });
        if (result.canceled || !result.assets[0]) return;
        const image = result.assets[0];
        photo = { id: randomUUID(), uri: image.uri, mimeType: image.mimeType || "image/jpeg",
          name: image.fileName || "课堂照片" };
        setPending(photo);
      }
      if (photo) return saveRecordPhoto(app.workspace, photo, scope || undefined);
    });
    if (saved) {
      app.refresh();
      onClose();
      app.notify(scope && !saved.data.classId ? "照片已保存到本机。原班级已移除，可稍后关联。" : "照片已保存到本机课堂记录");
    }
  }
  return <Modal visible transparent animationType={motion ? "fade" : "none"} onRequestClose={close}>
    <View style={{flex: 1, justifyContent: "flex-end", backgroundColor: "#10221D66"}} accessibilityViewIsModal>
      <Pressable accessible={false} importantForAccessibility="no" style={{flex: 1}} onPress={close}/>
      <View style={{backgroundColor: colors.card, borderTopLeftRadius: 22, borderTopRightRadius: 22,
        maxHeight: "90%", width: "100%", maxWidth: 640, alignSelf: "center"}}>
        <ScrollView bounces={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{
          paddingHorizontal: 22, paddingTop: 22, paddingBottom: Math.max(16, insets.bottom + 10), gap: 12}}>
          <Text accessibilityRole="header" style={ui.heading}>{discard ? "放弃这张照片？" : "添加照片到课堂记录"}</Text>
          {discard ? <>
            <Text style={ui.text}>这次选择的照片还没有存入课堂记录。</Text>
            <Button tone="primary" onPress={() => setDiscard(false)}>继续保存</Button>
            <Button tone="danger" onPress={onClose}>放弃这次记录</Button>
          </> : <>
            {pending ? <Button icon={RefreshCw} tone="primary" busy={op.busy} onPress={() => capture("retry")}>
              {op.busy ? "正在保存照片" : "重试保存照片"}
            </Button> : <>
              <Button icon={Camera} tone="primary" busy={op.busy} onPress={() => camera.blocked ? camera.openSettings() : capture("camera")}>
                {camera.blocked ? "去设置开启相机" : "拍一张"}
              </Button>
              <Button icon={Images} disabled={op.busy} onPress={() => capture("album")}>从相册选一张</Button>
            </>}
            <ErrorNotice error={op.error || camera.hint}/>
            <Button disabled={op.busy} onPress={close}>取消</Button>
          </>}
        </ScrollView>
      </View>
    </View>
  </Modal>;
}
