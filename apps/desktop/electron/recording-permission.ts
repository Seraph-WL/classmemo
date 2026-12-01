import type { MicrophoneAccess } from '@classmemo/shared';
import { shell, systemPreferences } from 'electron';

export function microphoneAccess(): MicrophoneAccess {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return 'unknown';
  return systemPreferences.getMediaAccessStatus('microphone');
}

// Only the teacher's explicit start action may bring up the operating system prompt.
export async function requireRecordingAccess() {
  let access = microphoneAccess();
  if (process.platform === 'darwin' && access === 'not-determined') {
    access = await systemPreferences.askForMediaAccess('microphone') ? 'granted' : 'denied';
  }
  if (access === 'restricted') throw Error('设备策略限制了麦克风，请联系设备管理员。');
  if (access === 'denied') throw Error('麦克风权限已关闭。');
}

export async function openPermissionSettings(kind: unknown) {
  let url: string;
  let path: string;
  if (kind === 'microphone' && process.platform === 'win32') {
    url = 'ms-settings:privacy-microphone';
    path = '设置 → 隐私 → 麦克风，允许桌面应用访问麦克风';
  } else if ((kind === 'microphone' || kind === 'input') && process.platform === 'darwin') {
    url = 'x-apple.systempreferences:com.apple.preference.security?' + (kind === 'input' ? 'Privacy_ListenEvent' : 'Privacy_Microphone');
    path = '系统设置 → 隐私与安全性 → ' + (kind === 'input' ? '输入监控' : '麦克风');
  } else {
    throw Error('此设备无法直接打开此项权限设置。');
  }
  try { await shell.openExternal(url); }
  catch { throw Error('请手动打开「' + path + '」。'); }
}
