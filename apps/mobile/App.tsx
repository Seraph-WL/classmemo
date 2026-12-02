import { syncStatusLabel } from "@classmemo/shared";
import { Activity, useEffect, useState } from "react";
import {
  ActivityIndicator,
  BackHandler,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import {
  BookMarked,
  BookOpen,
  Check,
  ChevronDown,
  ClipboardCheck,
  FilePenLine,
  LayoutDashboard,
  Mic,
  Settings2,
  Square,
  Users,
} from "lucide-react-native";
import { openMobileWorkspace, type MobileWorkspace } from "./src/data";
import { Button, ErrorNotice, IconButton } from "./src/components/common";
import {
  MobileProvider,
  message,
  useMobile,
} from "./src/ui/context";
import { MotionSurface, useMotionEnabled } from "./src/ui/Motion";
import { useTheme } from "./src/ui/theme";
import { IncomingPhotos } from "./src/screens/IncomingPhotos";
import { HomeScreen } from "./src/screens/Home";
import {
  RecordsScreen,
  RecordingSetup,
  TasksSheet,
} from "./src/screens/Records";
import { QuestionsScreen } from "./src/screens/Questions";
import { ClassesSheet, StudentsScreen } from "./src/screens/Students";
import { SettingsSheet, SyncSheet } from "./src/screens/Settings";

const tabs = [
  { id: "home" as const, label: "工作台", screen: HomeScreen, icon: LayoutDashboard },
  { id: "records" as const, label: "记录", screen: RecordsScreen, icon: FilePenLine },
  { id: "questions" as const, label: "题库", screen: QuestionsScreen, icon: BookOpen },
  { id: "students" as const, label: "学生", screen: StudentsScreen, icon: Users },
];

function Workbench() {
  const motion = useMotionEnabled();
  const { colors, ui } = useTheme();
  const app = useMobile();
  const insets = useSafeAreaInsets();
  const activeTasks = app.tasks.filter(
    (task) => task.status === "running" || task.status === "queued",
  ).length;
  const selectedClass = app.classes.find((item) => item.id === app.classId);
  useEffect(() => {
    if (app.sheets.length || (!app.hasRecording && !app.pendingAudio)) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      if (app.hasRecording) app.open(<RecordingSetup />);
      else app.notify("原始录音尚未完成保存，请点击顶部“重试保存”。");
      return true;
    });
    return () => back.remove();
  }, [app.sheets.length, app.hasRecording, app.pendingAudio]);
  return (
    <SafeAreaView style={ui.root} edges={["top", "left", "right"]}>
      <StatusBar style="auto" />
      <View
        style={{ flex: 1, width: "100%", maxWidth: 860, alignSelf: "center" }}
      >
        <View style={{flex:1}}
          accessibilityElementsHidden={!!(app.sheets.length || app.confirmation)}
          importantForAccessibility={app.sheets.length || app.confirmation ? "no-hide-descendants" : "auto"}>
        <View style={ui.header}>
          <View style={ui.row}>
            <View style={ui.brandMark}>
              <BookMarked size={19} strokeWidth={1.6} color={colors.onAccent} />
            </View>
            <Text style={ui.brand}>ClassMemo</Text>
          </View>
          <View style={[ui.row, { gap: 2 }]}>
            <View>
              <IconButton
                icon={ClipboardCheck}
                label="处理任务"
                onPress={() => app.open(<TasksSheet />)}
              />
              {activeTasks > 0 && (
                <View pointerEvents="none"
                  style={{
                    position: "absolute",
                    right: 2,
                    top: 1,
                    minWidth: 13, paddingHorizontal: 2,
                    height: 13,
                    borderRadius: 7,
                    backgroundColor: colors.blue,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: 8, color: colors.onAccent }}>
                    {activeTasks > 99 ? "99+" : activeTasks}
                  </Text>
                </View>
              )}
            </View>
            <IconButton
              icon={Settings2}
              label="设置"
              onPress={() => app.open(<SettingsSheet />)}
            />
          </View>
        </View>
        <View
          style={[
            ui.row,
            ui.between,
            {
              paddingHorizontal: 21,
              paddingVertical: 10,
              backgroundColor: colors.card,
            },
          ]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`切换班级，当前${selectedClass?.data.name || "全部班级"}`}
            onPress={() => app.open(<ClassesSheet />)}
            style={[ui.row, { maxWidth: "70%" }]}
          >
            <Text
              numberOfLines={1}
              style={[ui.small, { color: colors.text, flexShrink: 1 }]}
            >
              {selectedClass?.data.name ||
                (app.classId ? "已选择班级" : "全部班级")}
            </Text>
            <ChevronDown size={12} color={colors.muted} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={`查看同步状态，${syncStatusLabel(app.sync)}`}
            hitSlop={6} onPress={() => app.open(<SyncSheet />)} style={[ui.row, { gap: 5, flexShrink: 1 }]}>
            <View
              style={{
                width: 5,
                height: 5,
                borderRadius: 3,
                backgroundColor:
                  app.sync?.status === "error" ? colors.orange : "#80a38e",
              }}
            />
            <Text numberOfLines={1} style={[ui.small, { fontSize: 11, flexShrink: 1 }]}>
              {syncStatusLabel(app.sync, true)}
            </Text>
          </Pressable>
        </View>
        {(app.hasRecording || app.pendingAudio || app.recordingError) && (
          <View style={ui.recording}>
            <Mic size={15} color={colors.red} />
            <View style={ui.grow}>
              <Text style={[ui.small, { color: colors.red }]}>
                {app.recording
                  ? "正在录音 · " +
                    String(Math.floor(app.recordingDuration / 60000)).padStart(
                      2,
                      "0",
                    ) +
                    ":" +
                    String(
                      Math.floor(app.recordingDuration / 1000) % 60,
                    ).padStart(2, "0")
                  : app.pendingAudio
                    ? "音频已采集，等待保存"
                    : app.hasRecording
                      ? "录音已中断，可保存已有音频"
                      : app.recordingError}
              </Text>
              {(app.recording || app.pendingAudio) && !!app.recordingError && (
                <Text style={[ui.small, { fontSize: 10, color: colors.red }]}>
                  {app.recordingError}
                </Text>
              )}
            </View>
            {app.hasRecording ? (
              <Button
                small
                icon={Square}
                busy={app.recordingBusy}
                onPress={app.stopRecording}
              >
                结束保存
              </Button>
            ) : app.pendingAudio ? (
              <Button
                small
                busy={app.recordingBusy}
                onPress={app.retryRecording}
              >
                重试保存
              </Button>
            ) : null}
          </View>
        )}
        <IncomingPhotos />
        <MotionSurface enabled={motion} transitionKey={app.route.tab}
          style={{ flex: 1 }}
          importantForAccessibility={
            app.sheets.length ? "no-hide-descendants" : "auto"
          }
        >
          {tabs.filter(tab => app.visitedTabs.includes(tab.id)).map(tab => {
            const visible = tab.id === app.route.tab;
            return (
              <Activity key={tab.id} mode={visible ? "visible" : "hidden"}>
                <View style={{ flex: 1 }} accessibilityElementsHidden={!visible}
                  importantForAccessibility={visible ? "auto" : "no-hide-descendants"}>
                  <tab.screen />
                </View>
              </Activity>
            );
          })}
        </MotionSurface>
        <View style={[ui.nav, { paddingBottom: Math.max(10, insets.bottom) }]}>
          {tabs.map((tab) => (
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: app.route.tab === tab.id }}
              onPress={() => app.navigate({ tab: tab.id })}
              key={tab.id}
              style={[
                ui.navItem,
                app.route.tab === tab.id && { backgroundColor: colors.blueSoft },
              ]}
            >
              <tab.icon
                size={21}
                strokeWidth={1.65}
                color={app.route.tab === tab.id ? colors.blue : colors.muted}
              />
              <Text
                style={[
                  ui.navText,
                  app.route.tab === tab.id && {
                    color: colors.blue,
                    fontWeight: "500",
                  },
                ]}
              >
                {tab.label}
              </Text>
            </Pressable>
          ))}
        </View>
        </View>
        {app.sheets.map((sheet, index) => (
          <MotionSurface enabled={motion} transitionKey={String(sheet.id)}
            key={sheet.id}
            style={[ui.overlay, { zIndex: 10 + index }]}
            pointerEvents={!app.confirmation && index === app.sheets.length - 1 ? "auto" : "none"}
            accessibilityElementsHidden={!!app.confirmation || index !== app.sheets.length - 1}
            importantForAccessibility={
              !app.confirmation && index === app.sheets.length - 1 ? "auto" : "no-hide-descendants"
            }
          >
            {sheet.content}
          </MotionSurface>
        ))}
        {app.confirmation && (
          <View style={ui.confirmBackdrop} accessibilityViewIsModal>
            <View style={ui.confirm}>
              <Text style={ui.heading}>{app.confirmation.title}</Text>
              <Text style={ui.text}>{app.confirmation.message}</Text>
              <View style={ui.row}>
                <Button
                  style={ui.grow}
                  onPress={() => app.answerConfirm(false)}
                >
                  取消
                </Button>
                <Button
                  style={ui.grow}
                  tone={app.confirmation.danger ? "danger" : "primary"}
                  onPress={() => app.answerConfirm(true)}
                >
                  {app.confirmation.label || "确认"}
                </Button>
              </View>
            </View>
          </View>
        )}
        {!!app.notification && (
          <View style={ui.toast} pointerEvents={app.notification.length > 80 ? "auto" : "none"} accessibilityLiveRegion="polite">
            <ScrollView style={{ maxHeight: 150 }} keyboardShouldPersistTaps="handled">
              <Text style={[ui.text, { fontSize: 12 }]}>{app.notification}</Text>
            </ScrollView>
            {app.notification.length > 80 && <Button small onPress={() => app.notify("")}>关闭提示</Button>}
          </View>
        )}
      </View>
    </SafeAreaView>
  );
}

function Startup() {
  const { colors, ui } = useTheme();
  const [workspace, setWorkspace] = useState<MobileWorkspace | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let alive = true;
    setError("");
    void openMobileWorkspace()
      .then((value) => {
        if (alive) setWorkspace(value);
      })
      .catch((error) => {
        if (alive) setError(message(error));
      });
    return () => {
      alive = false;
    };
  }, [retry]);
  if (!workspace)
    return (
      <SafeAreaView
        style={[ui.root, { justifyContent: "center", padding: 30 }]}
      >
        <View style={{ alignItems: "center", gap: 17, marginBottom: 25 }}>
          <View
            style={[ui.brandMark, { width: 47, height: 49, borderRadius: 14 }]}
          >
            <BookMarked size={27} color={colors.onAccent} strokeWidth={1.5} />
          </View>
          <Text style={[ui.brand, { fontSize: 24 }]}>ClassMemo</Text>
          <Text style={ui.small}>{error ? "工作空间未能打开" : "正在打开本地工作空间"}</Text>
          {!error && <ActivityIndicator color={colors.blue} />}
        </View>
        <ErrorNotice error={error} />
        {!!error && (
          <Button
            tone="primary"
            style={{ marginTop: 18 }}
            onPress={() => setRetry((value) => value + 1)}
          >
            重新打开工作空间
          </Button>
        )}
      </SafeAreaView>
    );
  return (
    <MobileProvider workspace={workspace}>
      <Workbench />
    </MobileProvider>
  );
}
export default function App() {
  return (
    <SafeAreaProvider>
      <Startup />
    </SafeAreaProvider>
  );
}
