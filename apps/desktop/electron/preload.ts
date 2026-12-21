import { contextBridge, ipcRenderer } from 'electron';
import type { AppEvent, DesktopBridge, RpcMethod } from '@classmemo/shared';

const bridge: DesktopBridge = {
  paddleOcr: action => ipcRenderer.invoke('classmemo:paddle-ocr', action),
  request: <T>(method: RpcMethod, params: Record<string, unknown> = {}) => ipcRenderer.invoke('classmemo:request', method, params) as Promise<T>,
  subscribe: listener => {
    const callback = (_event: Electron.IpcRendererEvent, payload: AppEvent) => listener(payload);
    ipcRenderer.on('classmemo:event', callback);
    return () => { ipcRenderer.removeListener('classmemo:event', callback); };
  },
  importPhotos: (context, retryToken) => ipcRenderer.invoke('classmemo:import-photos', context, retryToken),
  importRecordings: (context, retryToken) => ipcRenderer.invoke('classmemo:import-recordings', context, retryToken),
  restoreBackup: () => ipcRenderer.invoke('classmemo:restore-backup'),
  pickFiles: kind => ipcRenderer.invoke('classmemo:pick-files', kind),
  pickCornerFiles: () => ipcRenderer.invoke('classmemo:pick-files', 'corner'),
  readCornerText: id => ipcRenderer.invoke('classmemo:read-corner-text', id),
  readQuestionBank: id => ipcRenderer.invoke('classmemo:read-question-bank', id),
  previewResourcePage: (id, page) => ipcRenderer.invoke('classmemo:preview-resource-page', id, page),
  taxonomy: (subject, action, expectedVersion) => ipcRenderer.invoke('classmemo:taxonomy', subject, action, expectedVersion),
  readExamDataset: id => ipcRenderer.invoke('classmemo:read-exam-dataset', id),
  openPublisherBook: url => ipcRenderer.invoke('classmemo:open-publisher-book', url),
  downloadOfficialPaper: id => ipcRenderer.invoke('classmemo:download-official-paper', id),
  saveAttachmentCopy: id => ipcRenderer.invoke('classmemo:save-attachment-copy', id),
  getFnHold: recheck => ipcRenderer.invoke('classmemo:fn-state', recheck),
  setFnHold: (enabled) => ipcRenderer.invoke('classmemo:fn-set', enabled),
  microphoneAccess: () => ipcRenderer.invoke('classmemo:microphone-access'),
  openPermissionSettings: kind => ipcRenderer.invoke('classmemo:permission-settings', kind),
  sendFnContext: (token, classId, studentId) => ipcRenderer.send('classmemo:fn-context', token, classId, studentId),
  getReminders: () => ipcRenderer.invoke('classmemo:reminders-get'),
  setReminders: preferences => ipcRenderer.invoke('classmemo:reminders-set', preferences),
  testReminder: () => ipcRenderer.invoke('classmemo:reminders-test'),
  openReminderSettings: () => ipcRenderer.invoke('classmemo:reminders-open-settings'),
  teacherCollaboration: request => ipcRenderer.invoke('classmemo:teacher-collaboration', request),
  openQuickNote: () => ipcRenderer.invoke('classmemo:open-quick-note'),
  getShortcuts: () => ipcRenderer.invoke('classmemo:get-shortcuts'),
  setShortcut: (action, key) => ipcRenderer.invoke('classmemo:set-shortcut', action, key),
  updateDesktop: action => ipcRenderer.invoke('classmemo:update-desktop', action),
  exportCourseware: (data, format) => ipcRenderer.invoke('classmemo:export-courseware', data, format),
  exportPaper: (paperId, format, answers = false, layout) => ipcRenderer.invoke('classmemo:export-paper', paperId, format, answers, layout),
  importImage: (dataUrl, name) => ipcRenderer.invoke('classmemo:import-image', dataUrl, name),
  readAttachmentDataUrl: id => ipcRenderer.invoke('classmemo:read-image', id),
  printDocument: input => ipcRenderer.invoke('classmemo:print-document', input),
  homeworkGrantStatus: scope => ipcRenderer.invoke('classmemo:homework-status', scope),
  homeworkGrant: (action, scope) => ipcRenderer.invoke('classmemo:homework-grant', action, scope),
  attachmentUrl: id => `classmemo://attachment/${encodeURIComponent(id)}`,
  openExternal: url => ipcRenderer.invoke('classmemo:open-external', url),
  setUnsavedChanges: dirty => ipcRenderer.send('classmemo:dirty', dirty === true),
  setClassroomShield: enabled => ipcRenderer.invoke('classmemo:classroom-shield', enabled),
  classroomDisplays: () => ipcRenderer.invoke('classmemo:classroom-displays'),
  activityPreview: source => ipcRenderer.invoke('classmemo:activity-preview',source),
  closeActivityPreview: url => ipcRenderer.invoke('classmemo:activity-close',url),
  exportScienceFigure: (json, role) => ipcRenderer.invoke('classmemo:science-figure', json, role),
  exportBoard: board => ipcRenderer.invoke('classmemo:export-board', board),
  exportGreetings: (className, cards, batch) => ipcRenderer.invoke('classmemo:export-greetings', className, cards, batch),
  exportReading: (title, sentences) => ipcRenderer.invoke('classmemo:export-reading', title, sentences),
  presentClassroom: (snapshot, mode) => ipcRenderer.invoke('classmemo:present-classroom', snapshot, mode),
  updateClassroom: snapshot => ipcRenderer.invoke('classmemo:update-classroom', snapshot),
  closeClassroom: () => ipcRenderer.invoke('classmemo:close-classroom'),
  subscribeClassroom: listener => {
    const callback = (_event: Electron.IpcRendererEvent, open: boolean) => listener(open);
    ipcRenderer.on('classmemo:classroom-open', callback);
    return () => { ipcRenderer.removeListener('classmemo:classroom-open', callback); };
  },
  platform: process.platform,
};
contextBridge.exposeInMainWorld('classmemo', bridge);
