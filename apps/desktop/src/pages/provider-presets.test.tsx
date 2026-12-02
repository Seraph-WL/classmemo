import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ProviderProfile } from '@classmemo/shared';
import { SettingsSection } from './Settings';
import { providerPresets, presetProfile, protocolCapabilities } from './provider-presets';

const context = vi.hoisted(() => ({ providers: [] as ProviderProfile[], tasks: [], revision: 0, setDirty: vi.fn(),
  toast:vi.fn(), refresh:vi.fn(), confirm:vi.fn(async () => true) }));
vi.mock('../app-context', () => ({useApp: () => context}));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); context.providers = []; });

it('includes the legacy cloud services and only suggests capabilities supported by the native protocol', () => {
  const ids = providerPresets.map(p => p.id);
  for (const key of ['deepseek','qwen','ark','kimi','siliconflow','openai','anthropic','gemini','openrouter','doubao-asr','ollama']) {
    expect(ids).toContain(key);
  }
  for (const template of providerPresets) {
    const profile = presetProfile(template,'new-id');
    expect(profile.capabilities.every(c => protocolCapabilities[profile.protocol].includes(c))).toBe(true);
    expect(profile.defaults).toEqual([]);
  }
});

it('sets the correct transcription protocol and clears the previous provider key when changing templates', async () => {
  const request = vi.fn(async (method:string) => method === 'models.catalog' ? [] : true);
  vi.stubGlobal('classmemo', {request});
  render(<SettingsSection section="providers" />);
  fireEvent.click(screen.getByRole('button',{name:'添加模型服务'}));
  const modal = within(screen.getByRole('dialog'));
  fireEvent.change(modal.getByLabelText('服务商预设'), {target:{value:'deepseek'}});
  fireEvent.change(modal.getByLabelText('API 密钥'), {target:{value:'first-test-key'}});
  fireEvent.change(modal.getByLabelText('服务商预设'), {target:{value:'doubao-asr'}});
  await waitFor(() => expect(modal.getByLabelText('API 密钥')).toHaveProperty('value',''));
  expect(modal.getByLabelText('接口协议')).toHaveProperty('value','doubao');
  expect(modal.queryByRole('checkbox',{name:'视觉识别'})).toBeNull();
  fireEvent.change(modal.getByLabelText('API 密钥'), {target:{value:'second-test-key'}});
  fireEvent.click(modal.getByRole('button',{name:'保存服务'}));
  await waitFor(() => expect(request).toHaveBeenCalledWith('providers.save', {
    apiKey:'second-test-key',profile:expect.objectContaining({capabilities:['asr'],model:'bigmodel',options:{authMode:'apikey',resourceId:'volc.seedasr.sauc.duration'}}),
  }));
});

it('offers model-specific presets from the cloud tab and opens the documented model', async () => {
  const openExternal = vi.fn(async () => undefined);
  vi.stubGlobal('classmemo', {request: vi.fn(async () => []), openExternal});
  render(<SettingsSection section="providers" />);
  fireEvent.click(screen.getByRole('tab', {name: '云端服务'}));
  fireEvent.change(screen.getByLabelText('从云端预设添加服务'), {target: {value: 'kimi'}});
  const modal = within(screen.getByRole('dialog'));
  expect(modal.getByLabelText('服务名称')).toHaveProperty('value', 'Kimi · 月之暗面');
  const supported = within(modal.getByRole('group', {name: '支持的能力'}));
  expect(supported.getByRole('checkbox', {name: '视觉识别'})).toHaveProperty('checked', true);
  expect(supported.queryByRole('checkbox', {name: '语音转写'})).toBeNull();
  fireEvent.click(modal.getByRole('button', {name: '官方模型说明'}));
  await waitFor(() => expect(openExternal).toHaveBeenCalledWith('https://platform.kimi.com/docs/guide/kimi-k3-quickstart.md'));
});

it('edits an existing custom service without applying a template or rewriting its credential', async () => {
  context.providers = [{id:'saved',name:'我的课堂接口',protocol:'openai-compatible',location:'cloud',enabled:true,
    baseUrl:'https://example.org/teacher',model:'my-vision-v2',capabilities:['vision'],hasCredential:true,
    options:{maxTokens:1500}}];
  const request = vi.fn(async (method:string) => method === 'models.catalog' ? [] : true);
  vi.stubGlobal('classmemo',{request});
  render(<SettingsSection section="providers" />);
  fireEvent.click(screen.getByRole('button',{name:'编辑我的课堂接口'}));
  const modal = within(screen.getByRole('dialog'));
  expect(modal.queryByLabelText('服务商预设')).toBeNull();
  fireEvent.click(modal.getByRole('button',{name:'保存服务'}));
  await waitFor(() => expect(request).toHaveBeenCalledWith('providers.save',{profile:context.providers[0]}));
});
