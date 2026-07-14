import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type AppConfig = {
  asr_engine: string;
  doubao_app_id: string;
  doubao_url: string;
  doubao_resource_id: string;
  doubao_model_name: string;
  doubao_model_version: string;
  doubao_auth_mode: string;
  /** 录音键。默认 "CmdOrCtrl+Shift+Space"。`rebind` 命令写入。 */
  shortcut_record: string;
  /** 录音键触发方式:"toggle"(点击切换,默认) | "hold"(按住说话)。
   * `set_trigger_mode` 命令写入。 */
  shortcut_trigger_mode: string;
  /** 打开快记面板键。默认 "CmdOrCtrl+Shift+M"。`rebind` 命令写入。 */
  shortcut_open_panel: string;
  /** 打开今日待办键。默认 "CmdOrCtrl+Shift+T"。`rebind` 命令写入。 */
  shortcut_open_today: string;
  /** "light" | "dark" | "auto"(默认跟随系统)。见 `lib/theme.ts`。 */
  theme: string;
  /** 提示音效(录音开始/结束、保存成功):默认开启。`save_general_settings` 写入。 */
  play_sounds: boolean;
  /** 显示悬浮球:默认开启。`save_general_settings` 写入 + 立即生效。 */
  show_ball: boolean;

  // 模型下载源(国内镜像)。
  /** "official"(默认)| "mirror" | "custom"。`save_download_source` 写入,
   * 仅影响下一次发起的下载(进行中的下载不受影响)。 */
  download_source: string;
  /** `download_source === "custom"` 时用作 URL 前缀(直接拼在完整原始地址
   * 前面);其余取值下未使用,但仍保存以便切回「自定义」时找回上次填写。 */
  download_mirror_prefix: string;

  // 关闭主窗口行为 + 自定义提示音效。
  /** "tray"(默认,最小化到托盘)| "quit"(直接退出)。`save_close_behavior`
   * 写入,`lib.rs` 的 `CloseRequested` 处理器实时读取本字段决定分支。 */
  close_behavior: string;
  /** 自定义提示音效文件名(如 "custom.wav"),空串 = 使用内置合成音。
   * `set_custom_sound`/`clear_custom_sound` 写入,`sound.ts` 据此决定播放源。 */
  custom_sound_file: string;

  // 逐模型识别参数(字段名/默认值对齐 Rust AppConfig 子结构)。
  doubao_params: DoubaoParams;
  doubao_custom_fields: [string, string][];
  sense_voice_params: SenseVoiceParams;
  zipformer_params: ZipformerParams;
  funasr_params: FunasrParams;
  qwen3_params: Qwen3Params;
  asr_common: AsrCommon;

  // AI 模型(LLM provider + 参数 + 自定义 + 模板)。
  llm: LlmSettings;

  // 热词库(组管理 + 注入 ASR)。
  hotword_groups: HotwordGroup[];
};

/** 热词组。镜像 Rust `hotwords::HotwordGroup`。`readonly` 目前恒为
 * `false`(「班级名单自动组」会用到,当前无写入路径);`id` 由前端
 * `crypto.randomUUID()` 在新建组时生成。 */
export type HotwordGroup = {
  id: string;
  name: string;
  enabled: boolean;
  words: string[];
  readonly: boolean;
};

/** 生成参数(本产品新增)。镜像 Rust `llm::LlmParams`——
 * 三个字段都可能是 `null`(= 后端 `None`,该字段不会写进请求体);UI 上
 * 三个滑块/输入始终显示一个具体数值,保存时也总是回传具体数字,`null` 目前
 * 只会出现在"测试连接"用的极小 ping 请求里(Rust 侧内部构造,不经这个类型)。 */
export type LlmParams = {
  temperature: number | null;
  top_p: number | null;
  max_tokens: number | null;
};

/** 解析模板。镜像 Rust `config::Template`。`builtin` 的两条(课堂观察/
 * 家长沟通记录)可编辑名称/正文,但不可删除。 */
export type LlmTemplate = {
  id: string;
  name: string;
  body: string;
  builtin: boolean;
};

/** AI 模型设置。镜像 Rust `config::LlmSettings`。Key 不在这里——分商密钥
 * 随整份 config.json(Unix 0600)落盘在 Rust 侧,前端经
 * `getLlmKeyStatus()` 读取"是否已保存"而不是明文(`get_config` 下发的
 * 副本已剔除密钥字段)。
 * `params_per_provider` 按服务商分槶(原为单份全局
 * `params`):map 里没有该服务商 = 从未改过,前端用 `DEFAULT_LLM_PARAMS`
 * 兜底展示(镜像 Rust `LlmSettings::params_for` 的回落语义)。 */
export type LlmSettings = {
  provider: string;
  model_per_provider: Record<string, string>;
  base_url_custom: string;
  params_per_provider: Record<string, LlmParams>;
  active_template_id: string;
  templates: LlmTemplate[];
};

/** `LlmParams::default()` 的镜像(0.2/1.0/1024;与设计稿画面上的
 * 0.9/2048 不同,取舍见 Rust `llm.rs` 顶部注释)。`params_per_provider` 无该
 * 服务商条目时的前端展示兜底,与 Rust `params_for` 保持同一组数字。 */
export const DEFAULT_LLM_PARAMS: LlmParams = {
  temperature: 0.2,
  top_p: 1.0,
  max_tokens: 1024,
};

/** `list_llm_providers` 返回项。镜像 Rust `llm::ProviderPreset`——服务商 pill
 * 网格、非自定义服务商的只读 Base URL 展示、Ollama"免 Key"提示均读这份数据,
 * 不在前端另起一份可能与 Rust 预设表漂移的手抄副本。 */
export type LlmProviderPreset = {
  id: string;
  name: string;
  base_url: string;
  default_model: string;
  needs_key: boolean;
};

/** `test_llm_connection` 成功时的返回体。镜像 Rust `llm::LlmTestResult`。
 * 失败走 invoke 的 reject(字符串),`ollama_not_found:` 前缀区分"未检测到
 * 本地 Ollama"这一特殊态(展示安装引导卡)与其它通用错误。 */
export type LlmTestResult = {
  ok: boolean;
  latency_ms: number;
  message: string;
};

/** 豆包高级参数(22 项)+ 音频协议。镜像 Rust `asr::doubao::DoubaoRequestConfig`。 */
export type DoubaoParams = {
  enable_itn: boolean;
  enable_punc: boolean;
  enable_ddc: boolean;
  output_zh_variant: string;
  enable_nonstream: boolean;
  show_utterances: boolean;
  result_type: string;
  language: string;
  vad_segment_duration: number;
  end_window_size: number;
  force_to_speech_time: number;
  enable_accelerate_text: boolean;
  accelerate_score: number;
  ssd_version: string;
  corpus_boosting_table_id: string;
  corpus_correct_table_id: string;
  format: string;
  rate: number;
  bits: number;
  channel: number;
  operation: string;
  sequence: number;
};

export type SenseVoiceParams = { use_itn: boolean; language: string };
export type ZipformerParams = {
  max_active_paths: number;
  modeling_unit: string;
  enable_endpoint: boolean;
  rule1_min_trailing_silence: number;
  rule2_min_trailing_silence: number;
  rule3_min_utterance_length: number;
};
export type FunasrParams = {
  system_prompt: string;
  user_prompt: string;
  max_new_tokens: number;
  temperature: number;
  top_p: number;
  seed: number;
  itn: boolean;
  language: string;
};
export type Qwen3Params = {
  max_total_len: number;
  max_new_tokens: number;
  temperature: number;
  top_p: number;
  seed: number;
};
export type AsrCommon = {
  rate: number;
  channel: number;
  stream_simulate: boolean;
  hotword_llm_mode: string;
  hotword_replace: boolean;
  num_threads: number;
  provider: string;
  punctuation_mode: string;
  vad_threshold: number;
  vad_min_silence_duration: number;
  vad_min_speech_duration: number;
  vad_max_speech_duration: number;
};

/** `list_models` 返回项。镜像 Rust `models::ModelStatusDto`。 */
export type ModelStatusDto = {
  id: string;
  display_name: string;
  /** "sense_voice" | "zipformer" | "zipformer_zh" | "funasr_nano" | "qwen3_asr"(= asr_engine 取值)。 */
  kind: string;
  size_bytes: number;
  /** "not_downloaded" | "downloaded" | "downloading"。 */
  state: string;
  received?: number;
  total?: number;
};

/** `model:download-progress` 事件负载。 */
export type ModelProgress = { model_id: string; received: number; total: number | null };

/** `get_punct_model_status` 返回体。镜像 Rust `models::PunctModelStatusDto`。
 * 标点恢复模型同 silero-vad——不进 `list_models` 的五模型清单,不含"下载中"
 * 态,前端靠监听 `model:download-progress`/`-done`/`-error`(`model_id` =
 * 标点模型 id 常量字符串)三个事件自行维护"下载中"这一临时态。 */
export type PunctModelStatusDto = {
  /** "not_downloaded" | "downloaded"。 */
  state: string;
  /** 解压后近似体积(字节,约 20MB),供下载卡片展示预估大小。 */
  size_bytes: number;
};

/** `get_vad_model_status` 返回体。镜像 Rust `models::VadModelStatusDto`。
 * 结构与 `PunctModelStatusDto` 完全一致(同为"基础模型"):不进
 * `list_models` 的五模型清单,不含"下载中"态,前端靠监听
 * `model:download-progress`/`-done`/`-error`(`model_id === "silero-vad"`)
 * 三个事件自行维护"下载中"这一临时态。 */
export type VadModelStatusDto = {
  /** "not_downloaded" | "downloaded"。 */
  state: string;
  /** 近似体积(字节,约 2MB),供下载卡片展示预估大小。 */
  size_bytes: number;
};

/** `save_doubao_config` 的入参:5 个非密态豆包字段 + App ID(不含密钥)。 */
export type DoubaoConfigPatch = {
  doubao_app_id: string;
  doubao_url: string;
  doubao_resource_id: string;
  doubao_model_name: string;
  doubao_model_version: string;
  doubao_auth_mode: string;
};

/** `get_doubao_key_status` 的返回体:镜像 Rust `DoubaoKeyStatusDto`。豆包两个
 * 密钥槽(Access Token / API Key)是否已存进 config.json(
 * Unix 0600),不含明文——AsrTab 据此决定占位符文案 / 进入页面时是否需要
 * 调用 `revealSecret` 预填。 */
export type DoubaoKeyStatusDto = {
  has_token: boolean;
  has_api_key: boolean;
};

/**
 * `check_permissions` 的返回体:每个字段是 `src-tauri/src/permissions.rs`
 * `PermStatus::as_str()` 的取值之一——`"granted"` / `"denied"` /
 * `"not_determined"`。
 */
export type PermissionsDto = {
  mic: string;
  accessibility: string;
};

/**
 * `get_data_paths` 的返回体:镜像 Rust `DataPathsDto`。设置 → 数据与隐私页
 * 展示这几条真实路径(含 SQLite 数据库文件本身)+ "打开文件夹"按钮
 * (`@tauri-apps/plugin-opener` 的 `openPath`),外加导出/导入备份与一键清空。
 */
export type DataPathsDto = {
  /** `config.json` 所在目录。 */
  config_dir: string;
  /** 本地模型文件所在目录(可能尚不存在——从未下载过任何本地模型时)。 */
  models_dir: string;
  /** 滚动日志文件所在目录("帮助与反馈"→"打开日志
   * 目录"按钮使用)。 */
  logs_dir: string;
  /** SQLite 数据库文件路径(`<config_dir>/classmemo.db`)——学生/班级/事件/
   * 待办/原始转写全部落在这一个文件里。 */
  db_path: string;
};

/**
 * `bundle_logs` 的返回体。镜像 Rust
 * `feedback::BundleLogsResult`。曾经还有一个 `clipboard: boolean` 字段
 * (zip 是否成功以文件对象写入系统剪贴板,引导用户 ⌘V 粘贴进飞书表单
 * 附件栏)——后来去掉了:浏览器 web 表单的文件选择控件根本不接受系统
 * 剪贴板里的文件对象,用户真机复现"粘贴不进去",而前端还谎报"已复制"。
 * 现在只剩 `zip_path`,`GeneralTab.tsx` 用它在持久提示卡片里展示完整
 * 路径,并驱动"打开所在文件夹"按钮(见其顶部注释)。
 */
export type BundleLogsResult = {
  zip_path: string;
};

/**
 * `get_hotkey_status` 的返回体(取代旧的 per-kind `ShortcutStatusDto`
 * 注册试错模型——observe-only 的 keytap 引擎不做 OS 级注册,不存在"被占用/
 * 注册失败",见 `src-tauri/src/shortcuts.rs` 头注)。字段名
 * 直接对齐 Rust `HotkeyStatusDto` 的 JSON key。`ShortcutsTab`/`BallWindow`
 * 据此渲染"引擎生效 / 去开启辅助功能"状态。
 */
export interface HotkeyStatusDto {
  /** keytap 监听线程是否在跑(引擎生效)。 */
  active: boolean;
  /** 辅助功能授权态:granted/denied/not_determined。 */
  accessibility: string;
}

// ── 解析 → 确认 → 切班/建学生建班/存待整理·取消 ──
// 镜像 Rust `parser::{ParsedTodo, ParsedEvent}` / `matcher::{PickReason,
// PickCandidate}` / `pipeline::{CardBinding, EventCard, ParseSession,
// ConfirmTodo, ConfirmEvent, ConfirmPayload, RematchArgs, NewStudentArgs}`。
// DTO 字段名全部 snake_case(Rust 侧无 rename_all,serde 直接按字段名收发)。

/** 一条待办。镜像 Rust `parser::ParsedTodo`。 */
export type ParsedTodo = { content: string; due_at: string | null };

/** 解析出的一条事件(未绑定学生)。镜像 Rust `parser::ParsedEvent`——切班
 * `matchPersons` 回传的就是这份保留下来的解析结果(不重调 LLM)。 */
export type ParsedEvent = {
  person_ref: string;
  summary: string;
  tags: string[];
  severity: string;
  sentiment: string;
  occurred_at: string;
  todo: ParsedTodo | null;
};

/** 跨班/同名/同音选择器的一个候选人。镜像 Rust `matcher::PickCandidate`。 */
export type PickCandidate = {
  student_id: number;
  name: string;
  class_id: number;
  class_name: string;
  /** 展示提示,如「本班 · 最近 3 条」「三 1 班」。 */
  hint: string;
};

/** 一张事件卡的绑定态(`kind` 判别联合,镜像 Rust `pipeline::CardBinding`,
 * `#[serde(tag = "kind", rename_all = "snake_case")]`):
 * - `bound`:已自动绑定到某学生;
 * - `picker`:需老师点选(同名/同音/跨班),`reason` 给不同文案;
 * - `candidate`:全局未命中的新面孔,确认时留档候选。 */
export type CardBinding =
  | { kind: "bound"; student_id: number; student_name: string }
  | {
      kind: "picker";
      reason: "same_name" | "homophone" | "other_class";
      candidates: PickCandidate[];
    }
  | { kind: "candidate"; name: string };

/** 确认态里的一张事件卡(解析结果 + matcher 绑定态)。镜像 Rust
 * `pipeline::EventCard`。`parent_feedback` 为 true 时 `tags` 已含「家长反馈」。 */
export type EventCard = {
  person_ref: string;
  summary: string;
  tags: string[];
  severity: string;
  sentiment: string;
  occurred_at: string;
  todo: ParsedTodo | null;
  parent_feedback: boolean;
  binding: CardBinding;
};

/** 一次解析会话(确认页渲染的全部数据)。镜像 Rust `pipeline::ParseSession`。
 * `parse_ok=false` 表示解析失败、原文已转待整理,前端提示「已存待整理,可
 * 稍后重来」。 */
export type ParseSession = {
  record_id: number;
  class_id: number | null;
  raw_text: string;
  parse_ok: boolean;
  cards: EventCard[];
  unknown_persons: string[];
};

/** 解析入口的入参。镜像 Rust `pipeline::ParseArgs`。 */
export type ParseArgs = {
  raw_text: string;
  source: string;
  class_id: number | null;
  asr_engine: string;
};

/** 确认页一条事件的待办。镜像 Rust `pipeline::ConfirmTodo`。 */
export type ConfirmTodo = { content: string; due_at: string | null };

/** 确认页一张(可能已内联编辑过的)事件卡的最终形态。镜像 Rust
 * `pipeline::ConfirmEvent`。`student_id` 非空 = 绑定到已有学生(自动/选择器/
 * 关联已有);`student_id` 为空且 `candidate_name` 非空 = 留档候选;
 * `new_student_name` 非空 = 「新建学生」延后到确认保存才真正建库(修误点/
 * 重新解析留孤儿学生)——后端 `confirm()` 在**本次确认的同一事务内**建学生、
 * 拿新 id 写入该事件的 student_id(与 `student_id`/`candidate_name` 互斥,
 * 三者同一时刻至多一个非空);`skip=true` = 老师忽略这条,不写任何事件/候选。 */
export type ConfirmEvent = {
  student_id: number | null;
  candidate_name: string | null;
  new_student_name: string | null;
  summary: string;
  tags: string[];
  severity: string;
  sentiment: string;
  occurred_at: string;
  todo: ConfirmTodo | null;
  skip: boolean;
};

/** 一次确认的完整入参。镜像 Rust `pipeline::ConfirmPayload`。 */
export type ConfirmPayload = {
  record_id: number;
  class_id: number | null;
  events: ConfirmEvent[];
};

/** 切班重跑 matcher 的入参。镜像 Rust `pipeline::RematchArgs`——`events` 是
 * 前端保留的(可能已内联编辑过的)解析事件,`class_id` 是切换到的目标班级。 */
export type RematchArgs = {
  events: ParsedEvent[];
  class_id: number | null;
};

/** 建学生入参。镜像 Rust `pipeline::NewStudentArgs`(建全局学生
 * + 该班成员行)。 */
export type NewStudentArgs = {
  class_id: number;
  name: string;
  note: string | null;
};

/** 班级。镜像 Rust `store::classes::Class`。 */
export type Class = {
  id: number;
  name: string;
  note: string;
  archived: boolean;
  created_at: string;
};

// ── 右键菜单后端命令(前端在学生页/档案页/时间线行接入) ──

/** 编辑已保存事件的入参。镜像 Rust `dashboard::UpdateEventArgs`——`ConfirmEvent`
 * 的字段子集,不含 student_id/candidate_name/new_student_name/todo/skip
 * (绑定关系已定,编辑只改事件本身的展示字段)。 */
export type UpdateEventArgs = {
  id: number;
  summary: string;
  severity: string;
  sentiment: string;
  tags: string[];
  occurred_at: string;
};

/** 「手动记一条」里可选的待办入参。镜像 Rust `dashboard::ManualTodoArgs`。 */
export type ManualTodoArgs = {
  content: string;
  due_at: string | null;
};

/** 手动记一条学情事件的入参(绕开文字/语音→LLM→确认页,AI/ASR
 * 不可用或不想用时,老师能直接给学生记一条)。镜像 Rust
 * `dashboard::ManualEventArgs`。 */
export type ManualEventArgs = {
  student_id: number;
  summary: string;
  severity: string;
  sentiment: string;
  tags: string[];
  occurred_at: string;
  todo: ManualTodoArgs | null;
};

// ── 学生管理命令层(list/update/focused/alias/profile/class) ──
// 镜像 Rust `store::{Student, Alias, Event, Todo, RawRecord}` / `students_api::StudentProfileDto`。

/** 学生(全局,无 class_id)。镜像 Rust `store::students::Student`。 */
export type Student = {
  id: number;
  name: string;
  pinyin: string;
  note: string;
  focused: boolean;
  focused_at: string | null;
  created_at: string;
};

/** 别名。镜像 Rust `store::aliases::Alias`。`kind` ∈ "nickname" | "parent_title"。 */
export type Alias = { id: number; student_id: number; alias: string; kind: string };

/** `list_students_with_aliases` 的返回体:学生 + 其别名字符串列表(扁平化
 * 掉 `Alias.kind` 等字段,学生页即时筛选只需 alias 文本)。镜像 Rust
 * `students_api::StudentWithAliases`。 */
export type StudentWithAliases = { student: Student; aliases: string[] };

/** 一条已落库的事件。镜像 Rust `store::records::Event`。 */
export type Event = {
  id: number;
  record_id: number;
  student_id: number | null;
  candidate_name: string | null;
  summary: string;
  tags: string[];
  severity: string;
  sentiment: string;
  occurred_at: string;
};

/** 一条已落库的待办。镜像 Rust `store::records::Todo`。 */
export type Todo = {
  id: number;
  student_id: number | null;
  event_id: number | null;
  content: string;
  due_at: string | null;
  done: boolean;
  created_at: string;
};

/** 一条搜索命中(全局搜索)。镜像 Rust `dashboard::SearchHit`。`kind` ∈
 * "student" | "event" | "todo" | "record"；`student_id` 供命中项跳转学生档案。 */
export type SearchHit = { kind: string; id: number; title: string; subtitle: string; student_id: number | null };

/** 一条原始记录。镜像 Rust `store::records::RawRecord`。 */
export type RawRecord = {
  id: number;
  class_id: number | null;
  source: string;
  raw_text: string;
  audio_path: string | null;
  asr_engine: string;
  status: string;
  created_at: string;
};

/** `get_student_profile` 的返回体。镜像 Rust `students_api::StudentProfileDto`。
 * `classes` 为该生所属**全部**班级(多对多,取代旧的单一
 * `class_name`);`events`/`todos`/`records` 为跨该生所有班级合并的时间线;
 * `record_class_names`(record_id → 班级名)供时间线每行打「班级标签」。 */
export type StudentProfile = {
  student: Student;
  classes: Class[];
  aliases: Alias[];
  events: Event[];
  todos: Todo[];
  records: RawRecord[];
  record_class_names: Record<number, string>;
  /** 已存的 AI 学情小结正文(持久化;空串=从未生成)。 */
  summary_text: string;
  /** 学情小结生成时刻(本地 ISO;空串=从未生成),档案页显示「更新于 X」。 */
  summary_at: string;
  /** 派生「需留意」信号:过期未完成待办数 / 近14天负面数 / 近14天
   * 是否有高严重度。档案页据此显示派生提示,与今日页自动死规则同口径。 */
  overdue_count: number;
  neg_14d: number;
  high_14d: boolean;
};

export type ImportResult = { added: number; skipped: number };

// ── 今日页 today_overview(统计 + 重点关注,手动 ∪ 自动死规则) ──
// 镜像 Rust `dashboard::{FocusedStudentDto, TodayOverviewDto}`。

/** 一名被重点关注的学生。镜像 Rust `dashboard::FocusedStudentDto`。`manual=true`
 * 时是老师手动图钉(不受窗口限制,恒排最前);否则命中自动死规则(近 14 天
 * 负面 ≥2 / 近 14 天任一 high / 有过期未完成待办)。 */
export type FocusedStudent = { student: Student; reason: string; manual: boolean };

/** 今日页「正向表现」一条(带学生名)。镜像 Rust
 * `dashboard::PositiveEvent`——`student_id` 为空(留档候选,未绑定学生)时
 * `student_name` 也为空,前端据此决定卡片是否可点击跳档案。 */
export type PositiveEvent = { id: number; summary: string; student_id: number | null; student_name: string | null };

/** `today_overview` 的返回体。镜像 Rust `dashboard::TodayOverviewDto`。
 * `focused` 手动图钉排最前,其余按自动命中顺序追加(已手动的学生不重复出现)。 */
export type TodayOverview = {
  today_records: number;
  inbox_count: number;
  todo_count: number;
  focused: FocusedStudent[];
  positive_today: PositiveEvent[];
  todos_today: Todo[];
};

// ── 待整理(失败记录 + pending 候选)+ 候选关联/新建/忽略/重解析 ──
// 镜像 Rust `store::records::Candidate` / `dashboard::{InboxCandidateDto, InboxDto}`。

/** 一个待关联的候选人(解析未命中花名册的新面孔)。镜像 Rust
 * `store::records::Candidate`。`status` ∈ "pending" | "linked" | "ignored"。 */
export type Candidate = {
  id: number;
  name: string;
  class_id: number | null;
  status: string;
  linked_student_id: number | null;
  first_record_id: number;
};

/** 待整理页一条候选(附带其首次出现那条记录的原文,便于老师回看上下文)。
 * 镜像 Rust `dashboard::InboxCandidateDto`。 */
export type InboxCandidate = { candidate: Candidate; raw_text: string; class_id: number | null };

/** `list_inbox` 的返回体。镜像 Rust `dashboard::InboxDto`——`records` 是解析
 * 失败转 inbox 的原始记录,`candidates` 是全部 pending 候选。 */
export type Inbox = { records: RawRecord[]; candidates: InboxCandidate[] };

// ── 班级页聚合 class_dashboard ─────────────────────────
// 镜像 Rust `dashboard::{StudentActivity, ClassDashboardDto}`。

/** 「有动态」名单里的一名学生。镜像 Rust `dashboard::StudentActivity`。
 * `recent_events` 是近 7 天(班级活跃度窗口,与今日页重点关注的 14 天窗口
 * 无关)事件数;`tags` 是该生全部事件标签汇总,去重、保留出现顺序。 */
export type StudentActivity = { student: Student; recent_events: number; tags: string[] };

/** `class_dashboard` 的返回体。镜像 Rust `dashboard::ClassDashboardDto`。
 * `active` = 重点关注 ∪ 近 7 天有事件的学生(重点关注排前,其次近期事件多的
 * 在前);`roster` 是该班完整成员名单(`list_students(Some(class_id))`);
 * `available_tags` 供标签筛选胶囊。 */
export type ClassDashboard = {
  class: Class;
  student_count: number;
  week_records: number;
  open_todos: number;
  focused_count: number;
  active: StudentActivity[];
  roster: Student[];
  available_tags: string[];
};

export const cmd = {
  startRecording: () => invoke("start_recording"),
  stopRecording: () => invoke("stop_recording"),
  cancelRecording: () => invoke("cancel_recording"),
  getConfig: () => invoke<AppConfig>("get_config"),
  /** config 目录 + models 目录两条真实路径(数据与隐私页占位用)。 */
  getDataPaths: () => invoke<DataPathsDto>("get_data_paths"),
  setDoubaoCredentials: (appId: string, token: string) =>
    invoke("set_doubao_credentials", { appId, token }),
  saveDoubaoConfig: (cfgPatch: DoubaoConfigPatch) => invoke("save_doubao_config", { cfgPatch }),
  setDoubaoApiKey: (apiKey: string) => invoke("set_doubao_api_key", { apiKey }),
  /** 豆包两个密钥槽是否已存进 config.json(Unix 0600,不含明文)。 */
  getDoubaoKeyStatus: () => invoke<DoubaoKeyStatusDto>("get_doubao_key_status"),
  /**
   * 密钥回显守卫命令(小眼睛):严格白名单 `kind`——`"doubao_token"` /
   * `"doubao_api_key"` / `"llm_key_<7 个已知服务商 id>"`,其它一律被 Rust 侧
   * 拒绝(见 `config::is_valid_secret_kind`)。命中已知 kind 但 config.json
   * 里该字段为空 → reject("未保存")。调用时机:进入设置页 /
   * 切换 LLM 服务商时,已存密钥经此取回真值预填进 type=password 输入框
   * (原生真实长度掩码点),小眼睛只切 password↔text 不再触发取回。
   */
  revealSecret: (kind: string) => invoke<string>("reveal_secret", { kind }),
  setTheme: (theme: string) => invoke<void>("set_theme", { theme }),
  saveGeneralSettings: (playSounds: boolean, showBall: boolean) =>
    invoke<void>("save_general_settings", { playSounds, showBall }),
  /** 保存模型下载源。`source` ∈ "official"/"mirror"/"custom";
   * `mirrorPrefix` 仅在 "custom" 下生效,其余取值下传空串即可。仅影响下一次
   * 发起的下载,进行中的下载不受影响。 */
  saveDownloadSource: (source: string, mirrorPrefix: string) =>
    invoke<void>("save_download_source", { source, mirrorPrefix }),
  /** 关闭主窗口时的行为。`behavior` ∈ "tray"/"quit"。 */
  saveCloseBehavior: (behavior: string) => invoke<void>("save_close_behavior", { behavior }),
  /**
   * 选择本地音频文件作为自定义提示音效。`path` 是
   * `@tauri-apps/plugin-dialog` 的 `open()` 返回的绝对路径。Rust 侧校验
   * 扩展名(wav/mp3)+ 体积(≤1MB),失败时 reject 一条中文错误信息。
   */
  setCustomSound: (path: string) => invoke<void>("set_custom_sound", { path }),
  /** 清除自定义提示音效,回落到内置合成音。 */
  clearCustomSound: () => invoke<void>("clear_custom_sound"),
  checkPermissions: () => invoke<PermissionsDto>("check_permissions"),
  openPermissionSettings: (kind: "mic" | "accessibility") =>
    invoke<void>("open_permission_settings", { kind }),
  /**
   * 触发原生麦克风授权弹窗(短暂开一路真实采集流后立即关闭,音频全部
   * 丢弃)。仅用于 mic 状态为 `not_determined` 时——此时应用还没出现在
   * 系统设置的麦克风列表里,跳设置是死路;`denied` 仍走
   * `openPermissionSettings("mic")`。等待用户点弹窗时可能挂起数秒,
   * Rust 侧跑在 spawn_blocking 里,不会冻结 UI。
   */
  requestMicPermission: () => invoke<void>("request_mic_permission"),
  /**
   * 改绑某个快捷键。`kind` 是 `"record"`(录音键)、`"panel"`(打开快记面板键)
   * 或 `"today"`(打开今日待办键),对应 `src-tauri/src/shortcuts.rs` 的
   * `KIND_RECORD`/`KIND_PANEL`/`KIND_TODAY`。
   * 冲突检测=注册试错:失败时(非法组合/被占用)reject 一条中文错误信息,
   * 旧值保持不变(Rust 侧已把旧 accelerator 原样注册回去)。
   */
  rebind: (kind: "record" | "panel" | "today", accel: string) =>
    invoke<void>("rebind", { kind, accel }),
  /** 切换录音键触发方式("toggle" | "hold"),立即用新语义重新注册录音键。 */
  setTriggerMode: (mode: "toggle" | "hold") =>
    invoke<void>("set_trigger_mode", { mode }),
  /**
   * 后端 keytap 中继录制一个组合:走同一条 keytap 流临时中继捕获,
   * 能拿到 WebView 收不到的键、精确区分左右修饰键。阻塞至多 10s;取消/超时
   * 返回 `null`。取代旧的浏览器 `keydown`/`eventToAccelerator` DOM 归一化路径。
   * 见 `src-tauri/src/shortcuts.rs::record_hotkey`。
   */
  recordHotkey: () => invoke<string | null>("record_hotkey"),
  /**
   * 引擎是否生效 + 辅助功能授权态(取代 `get_shortcut_status`)。挂载/
   * 窗口重新聚焦之后重新拉取一次——`ShortcutsTab`/`BallWindow` 据此渲染
   * "引擎生效 / 去开启辅助功能"状态。见 `shortcuts.rs::get_hotkey_status`。
   */
  getHotkeyStatus: () => invoke<HotkeyStatusDto>("get_hotkey_status"),
  /**
   * 用户在系统设置授予辅助功能后,热启动 keytap 监听线程,免去重启应用。
   * 幂等:引擎已在跑时后端 `ensure_hotkey_active` 直接返回 `true`,不会重复
   * 建线程。权限页在辅助功能变为 `granted`(挂载/窗口重获焦点重查命中)时
   * 调用。返回引擎是否生效。 */
  reinitHotkey: () => invoke<boolean>("reinit_hotkey"),

  // ── 语音识别引擎 / 参数 / 本地模型 ──
  /** 切换 ASR 引擎(豆包 + 4 个本地引擎),立即生效(下次录音即用)。 */
  setAsrEngine: (engine: string) => invoke<void>("set_asr_engine", { engine }),
  /** 保存某分区识别参数(整段替换)。section ∈ doubao/doubao_custom/
   * sense_voice/zipformer/funasr/qwen3/common;params 为该分区完整结构。 */
  saveAsrParams: (section: string, params: unknown) =>
    invoke<void>("save_asr_params", { section, params }),
  /** 列出四个本地模型的下载状态(含下载中进度快照)。 */
  listModels: () => invoke<ModelStatusDto[]>("list_models"),
  /** 开始下载某本地模型:离线模型(SenseVoice/FunASR/Qwen3)附带拉取
   * silero-vad;无内置标点的模型(SenseVoice/Zipformer/ZipformerZh)附带拉取
   * 标点恢复模型——两者按能力独立判定,SenseVoice 会同时触发两个基础模型。 */
  downloadModel: (id: string) => invoke<void>("download_model", { id }),
  /** 单独重试 silero-vad 下载(附带下载失败后的「重试」按钮;不依赖任何
   * 主模型的下载状态,同 `download_model` 走 `model:download-*` 事件上报,
   * `model_id` 固定为 `"silero-vad"`)。 */
  retryVadDownload: () => invoke<void>("retry_vad_download"),
  /** 查询 silero-vad 的磁盘状态(设置页"基础模型"分组下 VAD 卡片初始渲染
   * 用)。 */
  getVadModelStatus: () => invoke<VadModelStatusDto>("get_vad_model_status"),
  /** 删除已下载的 silero-vad。VAD 不是识别引擎,无「当前正用」校验,幂等
   * (未下载时调用也是 Ok)。 */
  deleteVadModel: () => invoke<void>("delete_vad_model"),
  /** 查询标点恢复模型的磁盘状态(设置页「标点恢复」下载卡片初始渲染用)。 */
  getPunctModelStatus: () => invoke<PunctModelStatusDto>("get_punct_model_status"),
  /** 触发标点恢复模型下载。同 silero-vad:命令本身立即返回,不追踪服务端
   * "下载中"态,失败只经 `model:download-error` 上报,不 reject。 */
  downloadPunctModel: () => invoke<void>("download_punct_model"),
  /** 取消下载并清理 .part。 */
  cancelDownload: (id: string) => invoke<void>("cancel_download", { id }),
  /** 删除已下载模型(当前引擎正用/下载中时被后端拒绝)。 */
  deleteModel: (id: string) => invoke<void>("delete_model", { id }),
  /** 删除已下载的标点恢复模型。标点模型不是识别引擎,无「当前正用」校验,
   * 幂等(未下载时调用也是 Ok)。 */
  deletePunctModel: () => invoke<void>("delete_punct_model"),

  // ── AI 模型(LLM provider + 参数 + 自定义 + 模板) ──
  /** 服务商预设表(单一数据源,见 `LlmProviderPreset` 顶部注释)。 */
  listLlmProviders: () => invoke<LlmProviderPreset[]>("list_llm_providers"),
  /** 每个服务商是否已在 config.json 里存过 Key(Unix 0600,不含明文)。 */
  getLlmKeyStatus: () => invoke<Record<string, boolean>>("get_llm_key_status"),
  /** 保存服务商 + 分商模型 + 自定义 Base URL + 分商生成参数(整体替换,不含
   * 模板/密钥)。 */
  saveLlmSettings: (patch: {
    provider: string;
    model_per_provider: Record<string, string>;
    base_url_custom: string;
    params_per_provider: Record<string, LlmParams>;
  }) => invoke<void>("save_llm_settings", { patch }),
  /** 写入某服务商的 API Key 到 config.json(Unix 0600,kind `llm_key_<provider>`)。 */
  setLlmKey: (provider: string, key: string) => invoke<void>("set_llm_key", { provider, key }),
  /** 测试连接:小 prompt 往返。Ollama 会先探活,探活失败的错误消息带
   * `"ollama_not_found:"` 前缀(见 `LlmTestResult` 顶部注释)。 */
  testLlmConnection: () => invoke<LlmTestResult>("test_llm_connection"),
  /** 新建(`id` 传空串)或编辑模板。`builtin` 由后端按已有记录裁定,客户端
   * 传入值不会被信任。 */
  saveTemplate: (t: LlmTemplate) => invoke<void>("save_template", { t }),
  /** 删除自定义模板(内置模板会被后端拒绝)。 */
  deleteTemplate: (id: string) => invoke<void>("delete_template", { id }),
  /** 单选启用某模板。 */
  setActiveTemplate: (id: string) => invoke<void>("set_active_template", { id }),

  // ── 热词库(组管理 + 注入 ASR) ──
  /** 保存全部热词组(整段替换,前端持有完整标签墙状态)。 */
  saveHotwordGroups: (groups: HotwordGroup[]) =>
    invoke<void>("save_hotword_groups", { groups }),

  // ── 日志文件 + 帮助与反馈(去掉失真的剪贴板粘贴承诺) ──
  /** 打包 `<config_dir>/logs/` + 不含密钥的 manifest 成 zip,落盘到
   * `<config_dir>/feedback/`,尝试在 Finder/资源管理器里选中该文件(次要
   * 定位手段,失败不算命令失败——zip 已经落盘)。返回 zip 绝对路径,
   * `GeneralTab.tsx` 用它渲染一张不会自动消失的提示卡片(完整路径 + "打开
   * 所在文件夹"按钮),引导用户手动把文件拖进/上传进表单的「附件(日志/
   * 截图)」栏——不再声称"已复制,可直接粘贴":浏览器 web 表单的文件选择
   * 控件不接受系统剪贴板里的文件对象,旧版的粘贴承诺是失真的。 */
  bundleLogs: () => invoke<BundleLogsResult>("bundle_logs"),
  /** "快速反馈"/"反馈并附日志"按钮预填表单"操作系统"字段用的可读平台名
   * (如 "macOS"),纯 `std::env::consts::OS` 映射,不采集任何其他系统
   * 信息。 */
  getOsName: () => invoke<string>("get_os_name"),

  // ── 确认 / 切班 / 建学生建班 / 存待整理·取消 ──
  /** 解析入口(录音/文字 → 原文落库 pending → 组 prompt+名单 → run_parse 重试1次)。
   * 成功回传带事件卡的 ParseSession;解析失败时原文已转待整理、parse_ok=false
   * (不抛错,前端据此提示「已存待整理」)。 */
  parseTranscript: (args: ParseArgs) => invoke<ParseSession>("parse_transcript", { args }),
  /** 确认落库(确认页「保存」):事务写事件/待办/候选 + 原始记录转 confirmed
   * (全部成功或整体回滚)。`payload.events` 为老师可能已内联编辑过的最终事件
   * 列表——`skip=true` 的条目不写任何事件/候选;`student_id` 为空且
   * `candidate_name` 非空的写入候选表(pending)。 */
  confirmRecords: (payload: ConfirmPayload) => invoke<void>("confirm_records", { payload }),
  /** 切班:用保留的解析事件 + 目标班级名单重跑 matcher(**不重调 LLM**),返回
   * 新一组事件卡供确认页重渲染(即「切班只重跑 matcher」)。 */
  matchPersons: (args: RematchArgs) => invoke<EventCard[]>("match_persons", { args }),
  /** 建学生(picker「新建学生」+ 学生页手动添加共用):建全局学生 + 该班
   * 成员行,返回新 id 供前端回填绑定。姓名 trim 后为空则 reject。 */
  createStudent: (args: NewStudentArgs) => invoke<number>("create_student", { args }),
  /** 建班级(方式B 确认页「新建班级」+ 班级管理共用),返回新 id。名称
   * trim 后为空则 reject。 */
  createClass: (name: string, note?: string | null) =>
    invoke<number>("create_class", { name, note: note ?? null }),
  /** 存待整理(底栏):原始记录转 inbox,稍后可在待整理里重来。 */
  parkRecord: (recordId: number) => invoke<void>("park_record", { recordId }),
  /** 取消当前草稿:语音记录转待整理(珍贵、可恢复)、文字记录直接丢弃
   * (USER DECISION 2026-07-12)。 */
  cancelRecord: (recordId: number) => invoke<void>("cancel_record", { recordId }),
  /** 丢弃一条记录(待整理页「丢弃」):无条件转 discarded,不同于
   * `cancelRecord`——语音记录也不会被留在 inbox。 */
  discardRecord: (recordId: number) => invoke<void>("discard_record", { recordId }),
  /** 列出班级(面板班级切换器用);includeArchived 缺省只列未归档。 */
  listClasses: (includeArchived = false) =>
    invoke<Class[]>("list_classes", { includeArchived }),

  // ── 学生/班级管理命令层 ──
  /** 列学生:class_id 给定则只列该班成员,缺省(null)列全库(跨班);query
   * 按姓名/拼音 LIKE 过滤(可与 class_id 叠加)。 */
  listStudents: (classId: number | null, query: string | null) =>
    invoke<Student[]>("list_students", { classId, query }),
  /** 列学生 + 各自别名(学生页跨班列表用):class_id 给定则只列该班成员,
   * 缺省(null)列全库(跨班)。 */
  listStudentsWithAliases: (classId: number | null) =>
    invoke<StudentWithAliases[]>("list_students_with_aliases", { classId }),
  /** 改学生姓名/备注(改名会在 Rust 侧重算拼音)。 */
  updateStudent: (id: number, name: string, note: string) =>
    invoke<void>("update_student", { id, name, note }),
  /** 标记/取消「重点关注」,打/清 focused_at 时间戳。 */
  setStudentFocused: (id: number, focused: boolean) =>
    invoke<void>("set_student_focused", { id, focused }),
  /** 加一条别名(昵称/家长称呼),返回新 id。 */
  addAlias: (studentId: number, alias: string, kind: string) =>
    invoke<number>("add_alias", { studentId, alias, kind }),
  /** 删一条别名。 */
  deleteAlias: (id: number) => invoke<void>("delete_alias", { id }),
  /** 学生档案聚合(标签/别名 + 跨该生所有班级合并的时间线 + 待办 + 原始记录)。 */
  getStudentProfile: (id: number) => invoke<StudentProfile>("get_student_profile", { id }),
  /** 改班级名称/备注。 */
  updateClass: (id: number, name: string, note: string) =>
    invoke<void>("update_class", { id, name, note }),
  /** 归档/取消归档班级。 */
  archiveClass: (id: number, archived: boolean) =>
    invoke<void>("archive_class", { id, archived }),
  /** 把已有学生加入某班(档案页手动「加入班级」= 跨班关联)。 */
  addStudentToClass: (studentId: number, classId: number) =>
    invoke<void>("add_student_to_class", { studentId, classId }),
  /** 把学生移出某班(不删学生,其它班关系与全局档案保留)。 */
  removeStudentFromClass: (studentId: number, classId: number) =>
    invoke<void>("remove_student_from_class", { studentId, classId }),
  /** 批量粘贴导入名单:解析整列粘贴(Excel TSV)、去重、按班级建档。 */
  importRoster: (classId: number, text: string) =>
    invoke<ImportResult>("import_roster", { classId, text }),
  /** 今日页整体概览:统计 + 重点关注(手动 ∪ 自动死规则,全局不按班过滤)。 */
  todayOverview: () => invoke<TodayOverview>("today_overview"),
  /** 标记/取消待办完成。 */
  setTodoDone: (id: number, done: boolean) => invoke<void>("set_todo_done", { id, done }),
  /** 改已落库待办的内容/截止日(D:已保存数据可编辑)。content trim 后为空
   * 被后端拒绝;`done` 不走本命令,继续用 `setTodoDone`。 */
  updateTodo: (id: number, content: string, dueAt: string | null) =>
    invoke<void>("update_todo", { id, content, dueAt }),

  // ── 待整理列表 + 候选关联/新建/忽略 + 重新解析 ──
  /** 待整理页聚合:解析失败转 inbox 的原始记录 + 全部 pending 候选。 */
  listInbox: () => invoke<Inbox>("list_inbox"),
  /** 关联候选到已有学生:候选转 linked + 回填该候选名下(同记录、未绑定)
   * 的事件/待办 student_id。 */
  linkCandidate: (candidateId: number, studentId: number) =>
    invoke<void>("link_candidate", { candidateId, studentId }),
  /** 为候选新建学生(全局学生 + 该班成员行)并关联,返回新学生 id。 */
  newStudentForCandidate: (candidateId: number, classId: number, name: string) =>
    invoke<number>("new_student_for_candidate", { candidateId, classId, name }),
  /** 忽略一个候选(转 ignored,不再出现在待整理列表)。 */
  ignoreCandidate: (candidateId: number) => invoke<void>("ignore_candidate", { candidateId }),
  /** 重新解析一条既有 inbox 记录:先复位为 pending,再走同一条解析管线;
   * 成功回传带事件卡的 ParseSession 供确认页渲染,失败仍转回 inbox。 */
  reparseRecord: (recordId: number) => invoke<ParseSession>("reparse_record", { recordId }),

  // ── 全局搜索 + 手动生成学情摘要 ──
  /** 全局搜索:跨学生姓名/拼音、事件摘要、待办内容、原始记录文本,学生结果
   * 排最前;空 query 直接返回空数组。 */
  searchAll: (query: string) => invoke<SearchHit[]>("search_all", { query }),
  /** 手动触发生成该生学情摘要(调用用户在设置里配的 LLM 服务商,自由文本
   * 返回,不落库)。 */
  generateStudentSummary: (studentId: number) => invoke<string>("generate_student_summary", { studentId }),

  // ── 班级页聚合(统计 + 有动态 + 完整名单 + 可用标签) ──
  /** 班级页整体聚合:统计(学生数/本周记录/待办/重点关注数)+ 有动态学生
   * (重点关注 ∪ 近 7 天有事件)+ 完整名单 + 可用标签。 */
  classDashboard: (classId: number) => invoke<ClassDashboard>("class_dashboard", { classId }),

  // ── 右键菜单后端命令(前端在学生页/档案页/时间线行接入) ──
  /** 给学生临时加一条待办(不挂靠任何事件),返回新 todo id。content trim
   * 后为空会被后端拒绝。 */
  addTodo: (studentId: number, content: string, dueAt: string | null) =>
    invoke<number>("add_todo", { studentId, content, dueAt }),
  /** 删全局学生 + 名下所有数据(events/todos/aliases/成员行,candidates 的
   * 关联回退为 pending)。**不可逆**——调用前必须在前端做二次确认。 */
  deleteStudent: (id: number) => invoke<void>("delete_student", { id }),
  /** 删单条事件 + 它名下的待办。**不可逆**——调用前必须在前端做二次确认。 */
  deleteEvent: (id: number) => invoke<void>("delete_event", { id }),
  /** 编辑已保存事件(摘要/标签/严重度/情感/发生时间)。summary trim 后为空
   * 会被后端拒绝;不改绑定关系(student_id/record_id)。 */
  updateEvent: (args: UpdateEventArgs) => invoke<void>("update_event", { args }),
  /** 手动记一条学情事件(档案页「+ 手动记一条」/ 右键菜单「手动记
   * 一条」共用),不经文字/语音→LLM→确认页。summary trim 后为空会被后端
   * 拒绝;severity/sentiment 落到受控词表外会被后端兜底为 mid/neutral;
   * occurred_at 留空由后端落今天。返回新事件 id。 */
  addEvent: (args: ManualEventArgs) => invoke<number>("add_event", { args }),

  // ── 数据与隐私:导出/导入备份 + 一键清空(DataTab.tsx) ──
  /** 把当前 SQLite 数据库导出成一份独立快照文件(`VACUUM INTO`,内部
   * 无碎片、事务一致)。`destPath` 由前端的原生"保存文件"对话框选出。 */
  exportData: (destPath: string) => invoke<void>("export_data", { destPath }),
  /**
   * 导入一份数据备份文件,替换当前数据库。`srcPath` 由前端的原生"打开
   * 文件"对话框选出。Rust 侧会先只读校验该文件确实是本应用的备份(缺表则
   * reject 一条中文错误信息,原文件与当前数据库均不受影响),校验通过后
   * **热替换**正在使用的数据库连接——当次运行立即生效,不需要重启应用。
   */
  importData: (srcPath: string) => invoke<void>("import_data", { srcPath }),
  /** 一键清空全部课堂记录数据(学生/班级/事件/待办/别名/原始转写),不清
   * 配置/密钥/热词库等设置项。**不可逆**——调用前必须在前端做二次确认。 */
  clearAllData: () => invoke<void>("clear_all_data"),
};

export function onEvent<T>(name: string, cb: (payload: T) => void): Promise<UnlistenFn> {
  return listen<T>(name, (e) => cb(e.payload));
}
