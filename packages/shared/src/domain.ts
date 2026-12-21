export const ENTITY_KINDS = ['class', 'student', 'record', 'event', 'todo', 'question', 'paper', 'lesson', 'assessment', 'score', 'attendance', 'workstation'] as const;
export const MAX_ENTITY_BATCH_OPERATIONS = 10_000;
export const MAX_ENTITY_BATCH_BYTES = 7 * 1024 * 1024;
export type EntityKind = typeof ENTITY_KINDS[number];
export interface Entity<T = Record<string, unknown>> {
  id: string; kind: EntityKind; data: T; revision: number; updatedAt: string;
  deletedAt?: string | null; changeId?: string; deviceId?: string;
}
export interface ClassData { name: string; subject?: string; grade?: string; note?: string; color?: string; archived?: boolean; seatColumns?: number; }
export interface StudentData { name: string; classIds: string[]; aliases?: string[]; number?: string; note?: string; focused?: boolean; seat?: number; summary?: string; summaryAt?: string; summarySources?: string[]; }
export interface RecordData { attachmentKind?: 'photo'; fileModifiedAt?: string; observationDraft?: { observations: ObservationDraft[]; summary?: string }; text: string; title?: string; classId?: string; studentIds?: string[]; source: 'text' | 'recording' | 'import'; attachmentId?: string; status: 'draft' | 'pending' | 'confirmed'; transcript?: string; duration?: number; providerId?: string; }
export interface EventData { recordId?: string; studentId?: string; classId?: string; candidateName?: string; summary: string; tags?: string[]; severity?: 'low' | 'mid' | 'high'; sentiment?: 'positive' | 'neutral' | 'negative'; occurredAt?: string; }
export interface TodoData { content: string; studentId?: string; classId?: string; eventId?: string; done: boolean; dueAt?: string; }
export interface CurriculumRange { stage: '小学' | '初中' | '高中'; subject: string; grade: string; edition: string; volume: string; chapter: string; syllabus: string; knowledgePoints: string[]; resourceIds?: string[]; questionIds?: string[]; }
export interface QuestionData { externalSource?: { repository: string; version: string; commit: string; recordId: string; topicId: string }; teachingRange?: CurriculumRange; title?: string; stem: string; type: 'single' | 'multiple' | 'fill' | 'short' | 'essay'; options?: string[]; answer: string; explanation?: string; subject?: string; grade?: string; knowledgePoints?: string[]; difficulty?: 'easy' | 'medium' | 'hard'; attachmentIds?: string[]; figureAttachmentIds?: string[]; answerFigureAttachmentIds?: string[]; source?: string; reviewed?: boolean; }
export interface PaperItem { questionId: string; sourceStamp?: string; bankSnapshot?: boolean; points: number; question?: QuestionData; }
export interface PaperData { title: string; subject?: string; classId?: string; duration?: number; instructions?: string; items: PaperItem[]; }
export interface LessonSegment {
  name: string;
  minutes: number;
  /** Stable binding even when the teacher rearranges the deck. */
  slideId?: string;
}
export interface LessonData {
  segments?: LessonSegment[];
  lessonType?: '新授课' | '复习课' | '实验课' | '讲评课';
  keyPoints?: string;
  handout?: string;
  reflection?: string;
  periodId?:string; unitId?:string; progressCompletion?:boolean; teachingRange?: CurriculumRange; slides?: import('./courseware').CoursewareSlide[]; teachingResourceIds?: string[]; teachingQuestionIds?: string[]; syllabus?: string; knowledgePoints?: string[]; chapter?: string; title: string; classId?: string; subject?: string; date: string; startTime?: string; endTime?: string; objectives?: string; content?: string; status: 'planned' | 'completed'; }
export interface AssessmentData { teachingRanges?: CurriculumRange[]; title: string; classId?: string; classIds?: string[]; paperId?: string; date: string; maxScore: number; }
export interface ScoreData { assessmentId: string; studentId: string; classId?: string; score: number; maxScore?: number; comment?: string; wrongQuestionIds?: string[]; attachmentId?: string; reviewed?: boolean; }
export interface AttendanceData { classId: string; date: string; students: Record<string, 'present' | 'absent' | 'late' | 'leave'>; }
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export interface WorkstationData { namespace: 'teacher-workbench-v3'; collection: string; key: string; value: JsonValue; classId?: string; studentId?: string; attachmentIds?: string[]; }
export type CompletionBlock = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
export interface CompletionMessage { role: 'system' | 'user' | 'assistant'; content: string | CompletionBlock[]; }
export interface TokenUsage { requests: number; unreported: number; input: number; output: number; cached: number; cacheWrite: number; }
export interface CompletionParams { providerId?: string; deepThinking?: boolean; capability: 'text' | 'vision'; messages: CompletionMessage[]; temperature?: number; maxTokens?: number; }
export interface CompletionResult { text: string; }
export type Capability = 'asr' | 'tts' | 'text' | 'vision';
export type ProviderProtocol = 'openai-compatible' | 'ollama' | 'anthropic' | 'doubao' | 'sherpa-onnx' | 'system-tts';
export interface ProviderProfile { id: string; name: string; location: 'local' | 'cloud'; protocol: ProviderProtocol; capabilities: Capability[]; baseUrl?: string; model?: string; modelPath?: string; voice?: string; language?: string; enabled: boolean; defaults?: Capability[]; hasCredential?: boolean; options?: Record<string, unknown>; }
export interface ModelDescriptor { id: string; name: string; kind: string; engine: string; protocol: ProviderProtocol; capabilities: Capability[]; location: 'local' | 'cloud'; sizeBytes: number; downloadUrl?: string; installed: boolean; supported: boolean; available: boolean; status: 'installed' | 'not-installed'; description?: string; reason?: string; modelPath?: string; message?: string; }
export interface Attachment { id: string; name: string; mimeType: string; size: number; sha256: string; createdAt: string; }
export interface Task { id: string; kind: string; status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'; progress: number; message?: string; createdAt: string; updatedAt: string; result?: unknown; error?: string; }
export interface ListResult<T = Record<string, unknown>> { items: Entity<T>[]; total: number; }
export interface ListFilters { lessonPlansOnly?: boolean; observationTag?: string; recordId?: string; homeworkId?: string; collection?: string; subject?: string; status?: string; done?: boolean; date?: string; dateFrom?: string; dateTo?: string; assessmentId?: string; paperId?: string; focused?: boolean; deleted?: boolean; reviewed?: boolean; }
export interface ListParams { orderBy?: "dueAt"; kind?: EntityKind; kinds?: EntityKind[]; classId?: string; studentId?: string; query?: string; limit?: number; offset?: number; includeDeleted?: boolean; filters?: ListFilters; }
export interface SyncConfig { enabled: boolean; backend: 'webdav' | 's3'; endpoint: string; username?: string; password?: string; bucket?: string; region?: string; accessKeyId?: string; secretAccessKey?: string; prefix?: string; passphrase?: string; syncAttachments?: boolean; }
export interface SyncStatus { enabled: boolean; status: 'idle' | 'syncing' | 'error'; deviceId: string; pending: number; conflicts: number; lastSyncedAt?: string; error?: string; config?: Partial<SyncConfig>; }
export interface SyncChange { schemaVersion: 1; changeId: string; deviceId: string; entity: Entity; baseChangeId?: string | null; resolvedChangeIds?: string[]; }
export interface SyncConflict { id: string; entityId: string; local: Entity; remote: Entity; createdAt: string; }
export interface ObservationDraft { studentId?: string; candidateName?: string; summary: string; tags?: string[]; sentiment?: 'positive' | 'neutral' | 'negative'; severity?: 'low' | 'mid' | 'high'; todos?: string[]; }
export interface OrganizeResult { recordId: string; observations: ObservationDraft[]; summary?: string; }
export interface WorkspaceSummary { counts: Partial<Record<EntityKind, number>>; pendingRecords: number; openTodos: number; }
export type AppEvent = { type: string; task?: Task; entity?: Entity; state?: string; text?: string; recordId?: string; [key: string]: unknown; };
