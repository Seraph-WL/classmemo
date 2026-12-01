import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Attachment, DesktopBridge } from '@classmemo/shared';
import { QuestionRecognition } from './Questions';

const app = vi.hoisted(() => ({providers:[], setDirty:vi.fn(), toast:vi.fn(), confirm:vi.fn()}));
vi.mock('../app-context', () => ({useApp:() => app}));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function setup(name: string, mimeType: string) {
  let installed = false;
  const paddleOcr = vi.fn<NonNullable<DesktopBridge['paddleOcr']>>(async action => {
    if (action === 'install') installed = true;
    return {installed, downloading:false, receivedBytes:0, sizeBytes:54_000_000};
  });
  const request = vi.fn(async (method: string, params: {recognitionMode?: string}) => {
    if (method === "attachments.list") return [];
    if (params.recognitionMode === 'local' && !installed) return {questions:[], requiresOcrPack:true};
    return {questions:[{stem:'练习题', type:'short', answer:''}]};
  });
  vi.stubGlobal('classmemo', {paddleOcr, request});
  const file: Attachment = {id:'paper-1', name, mimeType, size:100, sha256:'', createdAt:''};
  render(<QuestionRecognition resource={{files:[file], initialDrafts:[], defaults:{}, answerIds:[], saveReviewed:vi.fn()}} onClose={() => {}} />);
  return {paddleOcr, request};
}

it('offers a download only after a PDF is found to contain scanned pages', async () => {
  const {paddleOcr, request} = setup('试卷.pdf', 'application/pdf');
  const begin = screen.getByRole('button', {name:'开始识别'});
  await waitFor(() => expect(begin.hasAttribute('disabled')).toBe(false));
  fireEvent.click(begin);
  const download = await screen.findByRole('button', {name:'下载并识别'});
  expect(paddleOcr).not.toHaveBeenCalledWith('install');
  expect(request).toHaveBeenCalledWith('questions.recognize', {attachmentId:'paper-1', recognitionMode:'local'});
  fireEvent.click(download);
  await screen.findByLabelText('参考答案', {exact:true});
  expect(paddleOcr.mock.calls.filter(([action]) => action === 'install')).toHaveLength(1);
  expect(request.mock.calls.filter(([method]) => method === 'questions.recognize').map(([,params]) => params.recognitionMode)).toEqual(['local', 'local']);
});

it('keeps the AI service path available without downloading the local pack', async () => {
  const {paddleOcr, request} = setup('试卷.png', 'image/png');
  await screen.findByRole('button', {name:'下载并识别'});
  fireEvent.change(screen.getByLabelText('识别方式'), {target:{value:'ai'}});
  fireEvent.click(screen.getByRole('button', {name:'开始识别'}));
  await waitFor(() => expect(request).toHaveBeenCalledWith('questions.recognize', {attachmentId:'paper-1', providerId:undefined}));
  expect(paddleOcr).not.toHaveBeenCalledWith('install');
});
