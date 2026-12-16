import { expect, it, vi } from 'vitest';
import type { DesktopBridge } from '@classmemo/shared';
import { installPromptCopyProtection, protectedPrompt } from './model-prompts';

it('masks names from all pages, including aliases and unsaved roster rows, without sending the roster', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce({total:2,items:[{data:{name:'李明', aliases:['小李']}}]})
    .mockResolvedValueOnce({total:2,items:[{data:{name:'李明远',aliases:['小远']}}]});
  const prompt = await protectedPrompt('请给李明远、小远、李明、小李、陈晨写评语', {request} as unknown as DesktopBridge, [{name:'陈晨'}]);
  expect(prompt).not.toMatch(/李|明|小远|陈晨/);
  expect(prompt).toMatch(/^请给【CM[^】]*】、/);
  expect(request).toHaveBeenLastCalledWith('entity.list',{kind:'student',offset:1,limit:500});
});
it('does not copy anything if the roster is incomplete', async () => {
  const request = vi.fn().mockResolvedValueOnce({total:2,items:[]});
  await expect(protectedPrompt('李明的评语', {request} as unknown as DesktopBridge)).rejects.toThrow('名单');
});
it('protects aliases in assistant prompts, preserving the existing number key and the explicit opt-out', async () => {
  const show = vi.fn();
  const u = { copyPromptModal: show, S: { settings:{ai:{mask:true}}, classes: [] }, UI: { page:'ai', toast:vi.fn() } };
  const request = vi.fn().mockResolvedValue({ total:1, items:[{ data:{name:'王颖',aliases:['小颖']} }] });
  const restore = installPromptCopyProtection(u, { request } as unknown as DesktopBridge);
  await u.copyPromptModal('【学生05】和小颖');
  expect(show).toHaveBeenCalledWith(expect.stringMatching(/^【学生05】和【CM[^】]+】$/));
  u.S.settings.ai.mask = false;
  await u.copyPromptModal('王颖和小颖');
  expect(show).toHaveBeenLastCalledWith('王颖和小颖');
  u.S.settings.ai.mask = true;
  const pending = u.copyPromptModal('不要打开旧的复制弹窗');
  restore();
  await pending;
  expect(show).toHaveBeenCalledTimes(2);
  expect(u.copyPromptModal).toBe(show);
});
