import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  BackHandler,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type ViewStyle,
} from "react-native";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileAudio,
  Image as PhotoIcon,
  FileText,
  Pause,
  Play,
  Search,
  X,
  type LucideIcon,
} from "lucide-react-native";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type {
  Attachment,
  Capability,
  Entity,
  EntityKind,
  StudentData,
} from "@classmemo/shared";
import { useTheme } from "../ui/theme";
import {
  formatDate,
  useDebounced,
  useEntities,
  useMobile,
  useResource,
} from "../ui/context";

export function Button({
  children,
  onPress,
  icon: Icon,
  tone = "default",
  label,
  busy = false,
  disabled = false,
  small = false,
  style,
}: {
  children: string;
  onPress?: () => void | Promise<void>;
  icon?: LucideIcon;
  tone?: "default" | "primary" | "soft" | "danger" | "amber" | "onPanel";
  label?: string;
  busy?: boolean;
  disabled?: boolean;
  small?: boolean;
  style?: ViewStyle;
}) {
  const { colors, ui } = useTheme();
  const tint =
    tone === "amber" ? "#291F15" : tone === "onPanel" ? colors.panelText : tone === "primary" ? colors.onAccent : tone === "danger" ? colors.red : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label || children}
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={() => void onPress?.()}
      style={({ pressed }) => [
        ui.button,
        tone === "primary" && ui.primary,
        tone === "amber" && { backgroundColor: colors.amber, borderColor: colors.amber },
        tone === "onPanel" && { backgroundColor: "transparent", borderColor: "transparent", paddingHorizontal: 6 },
        tone === "soft" && ui.soft,
        tone === "danger" && ui.danger,
        small && { minHeight: 44, paddingVertical: 8, paddingHorizontal: 11 },
        (disabled || busy) && (tone === "amber" ? { backgroundColor: colors.panelButton, borderColor: colors.panelLine } : { opacity: 0.5 }),
        pressed && { opacity: 0.72 },
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={tint} />
      ) : Icon ? (
        <Icon size={15} color={disabled && tone === "amber" ? colors.panelMuted : tint} strokeWidth={1.7} />
      ) : null}
      <Text style={[ui.buttonText, { color: disabled && tone === "amber" ? colors.panelMuted : tint }, small && { fontSize: 13 }]}>
        {children}
      </Text>
    </Pressable>
  );
}
export function IconButton({
  icon: Icon,
  label,
  onPress,
  disabled = false,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const { colors, ui } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [ui.iconButton, { opacity: disabled ? 0.35 : pressed ? 0.72 : 1 }]}
    >
      <Icon size={19} color={colors.text} strokeWidth={1.65} />
    </Pressable>
  );
}
export function Card({
  children,
  style,
}: {
  children: ReactNode;
  style?: ViewStyle;
}) {
  const { ui } = useTheme();
  return <View style={[ui.card, style]}>{children}</View>;
}
export function Header({
  title,
  subtitle,
  eyebrow,
  action,
}: {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  action?: ReactNode;
}) {
  const { ui } = useTheme();
  return (
    <View style={[ui.row, ui.between, { alignItems: "flex-start" }]}>
      <View style={ui.grow}>
        {eyebrow && <Text style={ui.eyebrow}>{eyebrow}</Text>}
        <Text style={ui.title}>{title}</Text>
        {subtitle && <Text style={ui.subtitle}>{subtitle}</Text>}
      </View>
      {action}
    </View>
  );
}
export function Input({
  label,
  hint,
  multiline,
  style,
  ...props
}: TextInputProps & { label?: string; hint?: string }) {
  const { ui, colors } = useTheme();
  return (
    <View style={ui.field}>
      {label && <Text style={ui.label}>{label}</Text>}
      <TextInput
        {...props}
        accessibilityLabel={props.accessibilityLabel || label}
        placeholderTextColor={props.placeholderTextColor ?? colors.placeholder}
        autoCorrect={props.autoCorrect ?? false}
        multiline={multiline}
        textAlignVertical={multiline ? "top" : "center"}
        style={[ui.input, multiline && { minHeight: 110 }, style]}
      />
      {hint && <Text style={[ui.small, { marginTop: 6 }]}>{hint}</Text>}
    </View>
  );
}
export function SearchInput({
  value,
  onChange,
  placeholder = "搜索…",
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const { colors, ui } = useTheme();
  return (
    <View style={[ui.row, { backgroundColor: colors.inputFill, borderRadius: 12, paddingLeft: 14, gap: 7 }]}>
      <Search size={18} color={colors.muted} />
      <TextInput
        accessibilityLabel={placeholder} value={value} onChangeText={onChange}
        placeholder={placeholder} placeholderTextColor={colors.placeholder} returnKeyType="search"
        style={[ui.input, { backgroundColor: "transparent", borderWidth: 0, flex: 1, paddingHorizontal: 2 }]}
      />
      {!!value && <IconButton icon={X} label="清除搜索" onPress={() => onChange("")} />}
    </View>
  );

}
export function ErrorNotice({
  error,
  retry,
}: {
  error?: string;
  retry?: () => void;
}) {
  const { colors, ui } = useTheme();
  return error ? (
    <View style={ui.error} accessibilityRole="alert">
      <AlertCircle size={16} color={colors.red} />
      <View style={ui.grow}>
        <Text style={ui.errorText}>{error}</Text>
        {retry && (
          <Button small onPress={retry}>
            重试
          </Button>
        )}
      </View>
    </View>
  ) : null;
}
export function Info({ children }: { children: string }) {
  const { ui } = useTheme();
  return (
    <View style={ui.info}>
      <Text style={ui.small}>{children}</Text>
    </View>
  );
}
export function Badge({
  children,
  tone = "muted",
}: {
  children: string;
  tone?: "muted" | "blue" | "green" | "orange" | "red";
}) {
  const { colors, ui } = useTheme();
  return (
    <View
      style={[
        ui.badge,
        {
          backgroundColor:
            tone === "green"
              ? colors.greenSoft
              : tone === "orange"
                ? colors.orangeSoft
                : tone === "blue"
                  ? colors.blueSoft
                  : tone === "red" ? colors.dangerSoft : colors.bg,
        },
      ]}
    >
      <Text style={[ui.badgeText, { color: colors[tone] }]}>{children}</Text>
    </View>
  );
}
export function Loading() {
  const { colors, ui } = useTheme();
  return (
    <View
      style={[ui.empty, { flexDirection: "row", justifyContent: "center" }]}
    >
      <ActivityIndicator color={colors.blue} />
      <Text style={ui.small}>正在读取本地数据…</Text>
    </View>
  );
}
export function Empty({
  icon: Icon = FileText,
  title,
  description,
  action,
}: {
  icon?: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  const { ui, colors } = useTheme();
  return (
    <View style={ui.empty}>
      <View style={ui.emptyIcon}>
        <Icon size={24} color={colors.blue} strokeWidth={1.5} />
      </View>
      <Text style={[ui.heading, { fontSize: 14, textAlign: "center" }]}>
        {title}
      </Text>
      <Text style={[ui.small, { textAlign: "center", maxWidth: 280 }]}>
        {description}
      </Text>
      {action}
    </View>
  );
}
export function Tabs<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
}) {
  const { colors, ui } = useTheme();
  return (
    <View style={ui.tabs}>
      {options.map((option) => (
        <Pressable
          accessibilityRole="tab"
          accessibilityState={{ selected: value === option.id }}
          key={option.id}
          onPress={() => onChange(option.id)}
          style={[ui.tab, value === option.id && { backgroundColor: colors.card }]}
        >
          <Text
            style={[
              ui.tabText,
              value === option.id && { color: colors.blue, fontWeight: "500" },
            ]}
          >
            {option.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
export function Pagination({
  page,
  total,
  size = 25,
  unit = "项",
  onChange,
}: {
  page: number;
  total: number | undefined;
  size?: number;
  unit?: string;
  onChange: (page: number) => void;
}) {
  const { colors, ui } = useTheme();
  const [lastTotal, setLastTotal] = useState(total);
  useEffect(() => {
    if (total === undefined) return;
    setLastTotal(total);
    const last = Math.max(0, Math.ceil(total / size) - 1);
    if (page > last) onChange(last);
  }, [page, total, size, onChange]);
  const count = total ?? lastTotal;
  if (!count) return null;
  const pages = Math.ceil(count / size);
  const current = Math.min(page + 1, pages);
  return (
    <View style={[ui.row, ui.wrap, { justifyContent: "flex-end", paddingVertical: 8 }]}>
      <Text style={ui.small}>共 {count} {unit}</Text>
      {pages > 1 && (
        <View style={[ui.row, { gap: 4, minHeight: 44 }]}>
          <IconButton label="上一页" disabled={current === 1} icon={ChevronLeft} onPress={() => onChange(current - 2)} />
          <Text accessibilityLiveRegion="polite" accessibilityLabel={`第 ${current} 页，共 ${pages} 页`}
            style={[ui.text, { color: colors.ink, fontVariant: ["tabular-nums"] }]}>
            第 {current} 页，共 {pages} 页
          </Text>
          <IconButton label="下一页" disabled={current === pages} icon={ChevronRight} onPress={() => onChange(current)} />
        </View>
      )}
    </View>
  );
}
export function Sheet({
  title,
  subtitle,
  children,
  footer,
  onClose,
  busy = false,
  scroll = true,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void | Promise<void>;
  busy?: boolean;
  scroll?: boolean;
}) {
  const { ui } = useTheme();
  const insets = useSafeAreaInsets();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  useEffect(() => {
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!busyRef.current) void closeRef.current();
      return true;
    });
    return () => listener.remove();
  }, []);
  return (
    <KeyboardAvoidingView
      style={ui.sheet}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      accessibilityViewIsModal
    >
      <View style={ui.sheetHeader}>
        <IconButton
          icon={ChevronLeft}
          label="关闭页面"
          disabled={busy}
          onPress={() => {
            if (!busy) void onClose();
          }}
        />
        <View style={ui.grow}>
          <Text style={ui.sheetTitle}>{title}</Text>
          {subtitle && (
            <Text style={[ui.small, { marginTop: 4 }]}>{subtitle}</Text>
          )}
        </View>

      </View>
      {scroll ? (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={ui.content}
          style={{ flex: 1 }}
        >
          {children}
        </ScrollView>
      ) : (
        <View style={{ flex: 1 }}>{children}</View>
      )}
      {footer && (
        <View
          style={[
            ui.sheetFooter,
            { paddingBottom: Math.max(16, insets.bottom + 8) },
          ]}
        >
          {footer}
        </View>
      )}
    </KeyboardAvoidingView>
  );
}
export function Select({
  label,
  value,
  options,
  onChange,
  hint,
}: {
  label: string;
  value: string;
  options: { id: string; label: string }[];
  onChange: (id: string) => void;
  hint?: string;
}) {
  const { colors, ui } = useTheme();
  const app = useMobile();
  return (
    <View>
      <Text style={ui.label}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}：${options.find((option) => option.id === value)?.label || "请选择"}`}
        onPress={() =>
          app.open(
            <ChoiceSheet
              title={label}
              options={options}
              selected={value}
              onSelect={(id) => {
                onChange(id);
                app.close();
              }}
            />,
          )
        }
        style={[ui.input, ui.row, ui.between]}
      >
        <Text style={[ui.text, { flex: 1 }]}>
          {options.find((option) => option.id === value)?.label || "请选择"}
        </Text>
        <ChevronDown size={15} color={colors.muted} />
      </Pressable>
      {hint && <Text style={[ui.small, { marginTop: 6 }]}>{hint}</Text>}
    </View>
  );
}
function ChoiceSheet({
  title,
  options,
  selected,
  onSelect,
}: {
  title: string;
  options: { id: string; label: string }[];
  selected: string;
  onSelect: (id: string) => void;
}) {
  const { colors, ui } = useTheme();
  const app = useMobile();
  const [query, setQuery] = useState("");
  return (
    <Sheet title={title} onClose={app.close} scroll={false}>
      <FlatList
        data={options.filter((option) =>
          option.label.toLowerCase().includes(query.trim().toLowerCase()),
        )}
        keyExtractor={(item) => item.id}
        contentContainerStyle={ui.content}
        ListHeaderComponent={
          options.length > 7 ? <SearchInput value={query} onChange={setQuery} placeholder="搜索选项" /> : undefined
        }
        ListEmptyComponent={
          <Empty title={query ? "没有匹配的选项" : "暂无可选项"}
            description={query ? "试试其他关键词。" : "返回查看可用设置。"}
            />
        }
        renderItem={({ item }) => (
          <Pressable accessibilityRole="button" accessibilityState={{selected:item.id === selected}} onPress={() => onSelect(item.id)} style={ui.item}>
            <Text style={[ui.text, ui.grow]}>{item.label}</Text>
            {item.id === selected && <Check size={17} color={colors.blue} />}
          </Pressable>
        )}
      />
    </Sheet>
  );
}
export function ClassSelect({
  value,
  onChange,
  label = "关联班级",
}: {
  value: string;
  onChange: (id: string) => void;
  label?: string;
}) {
  const app = useMobile();
  return (
    <Select
      label={label}
      value={value}
      options={[
        { id: "", label: "不限定班级" },
        ...app.classes.map((item) => ({ id: item.id, label: item.data.name })),
      ]}
      onChange={onChange}
    />
  );
}
export function ProviderSelect({
  value,
  onChange,
  capability,
}: {
  value: string;
  onChange: (id: string) => void;
  capability: Capability;
}) {
  const app = useMobile();
  const names = {
    asr: "语音转写",
    tts: "语音朗读",
    text: "文本理解",
    vision: "视觉识别",
  };
  const options = app.providers.filter(
    (profile) => profile.enabled && profile.capabilities.includes(capability),
  );
  return (
    <Select
      label={`${names[capability]}服务`}
      value={value}
      options={[
        { id: "", label: "使用默认服务" },
        ...options.map((item) => ({
          id: item.id,
          label: `${item.name} · ${item.location === "local" ? "本地" : "云端"}`,
        })),
      ]}
      onChange={onChange}
      hint={!options.length ? "尚未配置服务，可以先保存原始内容。" : undefined}
    />
  );
}
export function StudentSelect({
  value,
  onChange,
  classId,
  label = "关联学生",
}: {
  value: string;
  onChange: (id: string) => void;
  classId?: string;
  label?: string;
}) {
  const { colors, ui } = useTheme();
  const app = useMobile();
  const selected = useResource<Entity<StudentData> | null>(
    `student-name:${value}`,
    () =>
      value ? app.request("entity.get", { id: value }) : Promise.resolve(null),
  );
  return (
    <View>
      <Text style={ui.label}>{label}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={`${label}：${selected.data?.data.name || "待确认 / 不关联"}`}
        style={[ui.input, ui.row, ui.between]}
        onPress={() =>
          app.open(
            <EntityPicker
              kind="student"
              title={label}
              classId={classId}
              onSelect={(item) => {
                onChange(item?.id || "");
                app.close();
              }}
            />,
          )
        }
      >
        <Text numberOfLines={2} style={[ui.text, ui.grow]}>
          {selected.data?.data.name || "待确认 / 不关联"}
        </Text>
        <ChevronDown size={15} color={colors.muted} />
      </Pressable>
    </View>
  );
}
export function EntityPicker({
  kind,
  title,
  classId,
  onSelect,
}: {
  kind: EntityKind;
  title: string;
  classId?: string;
  onSelect: (item: Entity | null) => void;
}) {
  const { colors, ui } = useTheme();
  const app = useMobile();
  const [query, setQuery] = useState("");
  const search = useDebounced(query);
  const [page, setPage] = useState(0);
  const entities = useEntities(kind, {
    classId: classId || undefined,
    query: search || undefined,
    limit: 25,
    offset: page * 25,
  });
  useEffect(() => setPage(0), [search]);
  return (
    <Sheet title={title} onClose={app.close} scroll={false}>
      <FlatList
        data={entities.data?.items || []}
        keyExtractor={(item) => item.id}
        contentContainerStyle={ui.content}
        ListHeaderComponent={
          <View style={ui.stack}>
            <SearchInput
              value={query}
              onChange={setQuery}
              placeholder="搜索姓名、标题或关键词"
            />
            <Button small onPress={() => onSelect(null)}>
              不关联 / 待确认
            </Button>
            <ErrorNotice error={entities.error} retry={entities.reload} />
          </View>
        }
        renderItem={({ item }) => (
          <Pressable accessibilityRole="button" style={ui.item} onPress={() => onSelect(item)}>
            <Text style={[ui.text, ui.grow]}>
              {String(
                item.data.name || item.data.title || item.data.stem || item.id,
              )}
            </Text>
            <ChevronRight size={16} color={colors.muted} />
          </Pressable>
        )}
        ListEmptyComponent={
          entities.error ? undefined : entities.loading ? (
            <Loading />
          ) : (
            <Empty
              title="没有找到相关内容"
              description="请尝试其他关键词，或先创建对应资料。"
            />
          )
        }
        ListFooterComponent={
          <Pagination
            page={page}
            unit={kind === "student" ? "人" : "项"}
            total={entities.data?.total}
            onChange={setPage}
          />
        }
      />
    </Sheet>
  );
}
export function AttachmentBlock({ id }: { id: string }) {
  const { colors, ui } = useTheme();
  const app = useMobile();
  const file = useResource<{ attachment: Attachment; uri: string } | null>(
    `attachment:${id}`,
    async () => {
      const [attachment] = await app.request<Attachment[]>("attachments.list", { ids: [id] });
      if (!attachment) return null;
      return { attachment, uri: await app.workspace.attachmentUri(id) };
    },
  );
  if (file.error) return <ErrorNotice error={file.error} retry={file.reload} />;
  if (file.data === null && !file.loading) return <Text style={ui.small}>
    原始附件尚未到这台手机。请在手机和来源设备开启附件同步，联网后重新同步。
  </Text>;
  if (!file.data) return <Loading />;
  const { attachment, uri } = file.data;
  return (
    <Card>
      <View style={ui.row}>
        {attachment.mimeType.startsWith("image/") ? <PhotoIcon size={16} color={colors.muted} /> : <FileAudio size={16} color={colors.muted} />}
        <Text style={[ui.small, ui.grow]}>{attachment.name}</Text>
      </View>
      {attachment.mimeType.startsWith("image/") ? (
        <Image
          source={{ uri }}
          resizeMode="contain"
          accessibilityLabel={attachment.name}
          style={{ width: "100%", height: 220, borderRadius: 8 }}
        />
      ) : attachment.mimeType.startsWith("audio/") ||
        /\.(mp3|m4a|wav|ogg|aac)$/i.test(attachment.name) ? (
        <AudioPlayer uri={uri} />
      ) : (
        <Text style={ui.small}>原始文档已保留，可通过同步在桌面端查看。</Text>
      )}
    </Card>
  );
}
export function AudioPlayer({ uri }: { uri: string }) {
  const { ui } = useTheme();
  const player = useAudioPlayer({ uri });
  const status = useAudioPlayerStatus(player);
  return (
    <View style={[ui.row, ui.between]}>
      <Button
        small
        icon={status.playing ? Pause : Play}
        onPress={() => {
          if (status.playing) player.pause();
          else {
            if (status.didJustFinish) void player.seekTo(0);
            player.play();
          }
        }}
      >
        {status.playing ? "暂停播放" : "播放原始录音"}
      </Button>
      <Text style={ui.small}>
        {Math.floor(status.currentTime || 0)} /{" "}
        {Math.floor(status.duration || 0)} 秒
      </Text>
    </View>
  );
}
export function Toggle({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  const { colors, ui } = useTheme();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked: value }}
      style={[ui.row, { paddingVertical: 8 }]}
      onPress={() => onChange(!value)}
    >
      <View
        style={{
          width: 18,
          height: 18,
          borderRadius: 5,
          borderWidth: 1,
          borderColor: value ? colors.blue : colors.muted,
          backgroundColor: value ? colors.blue : colors.card,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {value && <Check size={13} color={colors.onAccent} />}
      </View>
      <Text style={[ui.text, ui.grow, { fontSize: 12 }]}>{label}</Text>
    </Pressable>
  );
}
