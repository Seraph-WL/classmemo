import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ProviderProfile } from '@classmemo/shared';
import { SettingsSection } from './Settings';
import { providerPresets, presetProfile, protocolCapabilities } from './provider-presets';

const context = vi.hoisted(() => ({ providers: [] as ProviderProfile[], tasks: [], revision: 0, setDirty: vi.fn(),
  toast:vi.fn(), refresh:vi.fn(), confirm:vi.fn(async () => true) }));
vi.mock('../app-context', () => ({useApp: () => context}));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); context.providers = []; });

it('includes the supported cloud services and only suggests capabilities supported by the native protocol', () => {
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
  fireEvent.click(screen.getByText(/手动管理模型服务/));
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
  fireEvent.click(screen.getByText(/手动管理模型服务/));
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

it('opens each teaching task with a single-purpose cloud preset and no protocol fields', async () => {
  const request = vi.fn(async (method:string) => method === 'models.catalog' ? [] : true);
  vi.stubGlobal('classmemo', { request });
  render(<SettingsSection section="providers" />);
  for (const [name,capability] of [['录音转文字','asr'], ['拍照识题与批改','vision'], ['评语与教案生成','text']]) {
    const card = within(screen.getByRole('region',{name}));
    fireEvent.click(card.getByRole('button',{name:'云端 API'}));
    const modal = within(screen.getByRole('dialog',{name}));
    expect(modal.queryByLabelText('接口协议')).toBeNull();
    fireEvent.change(modal.getByLabelText('API Key'), {target:{value:'local-test-key'}});
    fireEvent.click(modal.getByRole('button',{name:'保存并设为默认'}));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(request).toHaveBeenCalledWith('providers.save', {
      profile: expect.objectContaining({capabilities:[capability], defaults:[capability], location:'cloud', model:expect.any(String)}),
      apiKey:'local-test-key',
    });
  }
});

it('uses an installed speech pack directly and keeps local vision separate from text extraction', async () => {
  const request = vi.fn(async (method:string) => method === 'models.catalog'
    ? [{id:'voice',name:'本地转写',engine:'sense_voice',installed:true,modelPath:'/local'}] : true);
  vi.stubGlobal('classmemo',{request});
  render(<SettingsSection section="providers" />);
  const local = (name:string) => fireEvent.click(within(screen.getByRole('region',{name})).getByRole('button',{name:'本机离线'}));
  local('录音转文字');
  fireEvent.click(await screen.findByRole('button',{name:'启用并设为默认转写服务'}));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(request).toHaveBeenCalledWith('providers.save', {profile:expect.objectContaining({
    protocol:'sherpa-onnx', location:'local', modelPath:'/local', defaults:['asr'],
  })});
  local('拍照识题与批改');
  expect(screen.getByText(/不能批改答卷/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('本机视觉模型名称'),{target:{value:'installed-vision'}});
  fireEvent.click(screen.getByRole('button',{name:'保存并设为默认'}));
  await waitFor(() => expect(request).toHaveBeenCalledWith('providers.save', {profile:expect.objectContaining({
    protocol:'ollama', location:'local', model:'installed-vision', capabilities:['vision'], defaults:['vision'],
  })}));
});

it('probes an unsaved draft, clears stale feedback and keeps the manual catalog collapsed', async () => {
  const request = vi.fn(async (method:string) =>
    method === 'providers.test' ? {ok:true,message:'握手成功'} : []);
  vi.stubGlobal('classmemo',{request});
  render(<SettingsSection section="providers" />);
  expect(screen.getByText(/手动管理模型服务/).closest('details')?.open).toBe(false);
  const scene = within(screen.getByRole('region',{name:'录音转文字'}));
  fireEvent.click(scene.getByRole('button',{name:'云端 API'}));
  const modal = within(screen.getByRole('dialog'));
  const test = modal.getByRole('button',{name:'测试连接'});
  expect(test).toHaveProperty('disabled',true);
  const key = modal.getByLabelText('API Key');
  fireEvent.change(key,{target:{value:'draft-key'}});
  fireEvent.click(test);
  await modal.findByText('握手成功');
  expect(request).toHaveBeenCalledWith('providers.test', {
    apiKey:'draft-key', profile:expect.objectContaining({protocol:'doubao',capabilities:['asr']}),
  });
  expect(request).not.toHaveBeenCalledWith('providers.save', expect.anything());
  fireEvent.change(key,{target:{value:'another-key'}});
  expect(modal.queryByText('握手成功')).toBeNull();
});
