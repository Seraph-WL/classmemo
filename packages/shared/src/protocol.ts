import type { HomeworkScope } from './homework';
import type { AppEvent, Attachment } from './domain';
import type { PublicBoard, GreetingPng } from './class-board';
import type { ClassroomSnapshot } from './classroom';

export const RPC_METHODS = [
  'system.info', 'workspace.summary', 'workspace.demo', 'workspace.backup',
  'entity.list', 'entity.get', 'entity.put', 'entity.delete', 'entity.restore', 'entity.batch',
  'attachments.import', 'attachments.list',
  'providers.list', 'providers.save', 'providers.delete', 'providers.test', 'providers.models',
  'models.catalog', 'models.install', 'models.remove',
  'audio.start', 'audio.stop', 'audio.status', 'audio.import', 'tts.speak', 'tts.stop',
  'ai.complete', 'ai.usage', 'records.organize', 'records.confirm', 'questions.recognize', 'assessments.review', 'students.summarize',
  'tasks.list', 'tasks.cancel', 'sync.status', 'sync.configure', 'sync.run', 'sync.conflicts', 'sync.resolve',
] as const;
export type RpcMethod = typeof RPC_METHODS[number];
export interface RpcRequest { jsonrpc: '2.0'; id: string; method: RpcMethod; params: Record<string, unknown>; }
export interface RpcError { code: number; message: string; data?: unknown; }
export type RpcResponse = { jsonrpc: '2.0'; id: string; result: unknown } | { jsonrpc: '2.0'; id: string | null; error: RpcError };
export type CoursewareFormat = 'pptx' | 'student-pptx' | 'pdf' | 'html';
export type PaddleOcrAction = 'status' | 'install' | 'remove';
export interface PaddleOcrState {
  installed: boolean;
  downloading: boolean;
  receivedBytes: number;
  sizeBytes: number;
}
export type RecordingImportRow =
  | { name: string; state: 'saved'; recordId: string; attachmentId: string }
  | { name: string; state: 'existing' | 'trashed'; recordId: string }
  | { name: string; state: 'failed'; error: string };
export interface RecordingImportResult { rows: RecordingImportRow[]; retryToken?: string }
export interface RecordingImportContext { classId?: string; studentId?: string }
export type MicrophoneAccess = 'granted' | 'denied' | 'restricted' | 'not-determined' | 'unknown';

export interface DesktopBridge {
  paddleOcr?(action: PaddleOcrAction): Promise<PaddleOcrState>;
  teacherCollaboration?(request: import('./teacher-collaboration').TeacherCollaborationRequest): Promise<import('./teacher-collaboration').TeacherCollaborationResult>;
  request<T = unknown>(method: RpcMethod, params?: Record<string, unknown>): Promise<T>;
  subscribe(listener: (event: AppEvent) => void): () => void;
  importPhotos?(context: RecordingImportContext, retryToken?: string): Promise<RecordingImportResult>;
  importRecordings?(context: RecordingImportContext, retryToken?: string): Promise<RecordingImportResult>;
  restoreBackup?(): Promise<{ cancelled: boolean }>;
  pickFiles(kind: 'audio' | 'image' | 'document' | 'question-bank' | 'pdf'): Promise<Attachment[]>;
  pickCornerFiles?(): Promise<{ files: Attachment[]; issues: string[] }>;
  readCornerText?(id: string): Promise<string>;
  readQuestionBank?(id: string): Promise<string>;
  previewResourcePage?(id: string, page: number): Promise<{ page: number; total: number; image: string }>;
  readExamDataset?(id: string): Promise<string>;
  taxonomy?(subject: import('./taxonomy').TaxonomySubject, action: import('./taxonomy').TaxonomyAction, expectedVersion?: string): Promise<import('./taxonomy').TaxonomyResult>;
  openPublisherBook?(url: string): Promise<void>;
  downloadOfficialPaper?(id: string): Promise<Attachment>;
  saveAttachmentCopy?(id: string): Promise<{ cancelled: boolean }>;
  importImage(dataUrl: string, name?: string): Promise<Attachment>;
  readAttachmentDataUrl(id: string): Promise<string>;
  printDocument(input: { html: string; title?: string; format?: 'pdf' | 'print' }): Promise<{ cancelled: boolean; path?: string }>;
  getFnHold?(recheck?: boolean): Promise<import('./shortcuts').FnHoldState>;
  setFnHold?(enabled: boolean): Promise<import('./shortcuts').FnHoldState>;
  microphoneAccess?(): Promise<MicrophoneAccess>;
  openPermissionSettings?(kind: 'input' | 'microphone'): Promise<void>;
  sendFnContext?(token: string, classId?: string, studentId?: string): void;
  getReminders?(): Promise<import('./reminders').DesktopReminderState>;
  setReminders?(preferences: import('./reminders').DesktopReminderPreferences): Promise<import('./reminders').DesktopReminderState>;
  testReminder?(): Promise<void>;
  openReminderSettings?(): Promise<void>;
  openQuickNote?(): Promise<void>;
  getShortcuts?(): Promise<import('./shortcuts').ShortcutState>;
  setShortcut?(action: import('./shortcuts').ShortcutAction, key: string): Promise<import('./shortcuts').ShortcutState>;
  updateDesktop?(action: import('./courseware').UpdateAction): Promise<import('./courseware').DesktopUpdate>;
  exportCourseware?(document: import('./courseware').CoursewareDocument, format?: CoursewareFormat): Promise<{ cancelled: boolean; path?: string }>;
  exportPaper(paperId: string, format: 'pdf' | 'print' | 'pptx', answers?: boolean, layout?: import('./publication').PaperLayout): Promise<{ cancelled: boolean; path?: string }>;
  homeworkGrantStatus?(scope: HomeworkScope): Promise<{listening: boolean; grants: number}>;
  homeworkGrant?(action: 'issue' | 'revoke', scope: HomeworkScope): Promise<{cancelled: boolean}>;
  attachmentUrl(id: string): string;
  openExternal(url: string): Promise<void>;
  setUnsavedChanges?(dirty: boolean): void;
  setClassroomShield?(enabled: boolean): Promise<void>;
  classroomDisplays?(): Promise<{ shielded?: boolean; extended: boolean; viewer: 'closed' | 'local' | 'extended' }>;
  activityPreview?(source:string): Promise<string>;
  closeActivityPreview?(url:string): Promise<void>;
  exportScienceFigure?(json: string, role: 'student'|'solution'): Promise<{cancelled: boolean}>;
  exportBoard?(board: PublicBoard): Promise<{cancelled: boolean}>;
  exportGreetings?(className: string, cards: GreetingPng[], batch: boolean): Promise<{cancelled: boolean}>;
  exportReading?(title: string, sentences: string[]): Promise<{cancelled: boolean}>;
  presentClassroom?(snapshot: ClassroomSnapshot, mode?: 'windowed' | 'fullscreen'): Promise<void>;
  updateClassroom?(snapshot: ClassroomSnapshot): Promise<boolean>;
  closeClassroom?(): Promise<void>;
  subscribeClassroom?(listener: (open: boolean) => void): () => void;
  platform: string;
}

export function isRpcMethod(value: unknown): value is RpcMethod {
  return typeof value === 'string' && (RPC_METHODS as readonly string[]).includes(value);
}
