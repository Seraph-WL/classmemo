import { act } from 'react';
import { fireEvent, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { characterPreset } from '@classmemo/shared';
import { mountCharacterPicker } from './character-library';
import type { Upstream } from './runtime';

function fixture(kind: 'teacher' | 'student', existing = false) {
  const host = document.createElement('div');
  document.body.append(host);
  const custom = { id: 'custom-95de6fb7-31ec-4215-bede-8d62cfd63f33', name: '数学小组长', baseId: 'representative-math-F', accent: '#885533' };
  const original = { id: 'example', role: '班长', subject: '数学', gender: 'M', ...(existing ? { characterId: custom.id } : {}) };
  const u: Upstream = { S: { classes: [{ students: [original] }], settings: { characterLibrary: existing ? [custom] : [], teacher: { gender: 'F' } } }, save: vi.fn() };
  const onApply = vi.fn();
  let close: () => void;
  act(() => { close = mountCharacterPicker(u, host, { kind, person: original, onApply }); });
  return { u, original, onApply, custom, view: within(host), close: () => act(() => { close(); host.remove(); }) };
}

describe('workstation character picker', () => {
  it('pages a large catalog, restricts assignments by type and only changes the returned ID', () => {
    const f = fixture('student');
    try {
      expect(f.view.getAllByRole('button', { name: /^选择.+（[男女]版）$/ })).toHaveLength(6);
      fireEvent.change(f.view.getByLabelText('角色类型'), { target: { value: 'representative' } });
      fireEvent.change(f.view.getByLabelText('筛选形象版本'), { target: { value: 'F' } });
      fireEvent.change(f.view.getByLabelText('搜索角色'), { target: { value: '数学' } });
      fireEvent.click(f.view.getByRole('button', { name: /^选择.+（女版）$/ }));
      expect(f.onApply).toHaveBeenLastCalledWith('representative-math-F');
      expect(f.original).toEqual({ id: 'example', role: '班长', subject: '数学', gender: 'M' });
      fireEvent.click(f.view.getByRole('button', { name: '恢复自动匹配' }));
      expect(f.onApply).toHaveBeenLastCalledWith('');
    } finally { f.close(); }
  });
  it('creates a student role from teacher settings, edits it and keeps it out of teacher choices', () => {
    const f = fixture('teacher');
    try {
      fireEvent.click(f.view.getByRole('button', { name: '自定义角色' }));
      fireEvent.click(f.view.getByRole('button', { name: '新建角色' }));
      fireEvent.change(f.view.getByLabelText('类型', { exact: true }), { target: { value: 'committee' } });
      fireEvent.change(f.view.getByLabelText('角色名称'), { target: { value: '科学组组长' } });
      expect(f.view.getByLabelText('导入正面图片')).toBeTruthy();
      expect(f.view.getByLabelText('导入背面图片')).toBeTruthy();
      fireEvent.click(f.view.getByRole('button', { name: '保存角色' }));
      const saved = f.u.S.settings.characterLibrary[0];
      expect(saved.name).toBe('科学组组长');
      expect(characterPreset(saved.baseId)?.kind).toBe('committee');
      fireEvent.click(f.view.getByRole('button', { name: /^编辑科学组组长/ }));
      fireEvent.change(f.view.getByLabelText('角色名称'), { target: { value: '学科组长' } });
      fireEvent.click(f.view.getByRole('button', { name: '保存角色' }));
      expect(f.u.S.settings.characterLibrary).toHaveLength(1);
      expect(f.u.S.settings.characterLibrary[0].name).toBe('学科组长');
      fireEvent.click(f.view.getByRole('button', { name: '选择形象' }));
      fireEvent.change(f.view.getByLabelText('搜索角色'), { target: { value: '学科组长' } });
      expect(f.view.getByText('没有找到匹配的角色。')).toBeTruthy();
      expect(f.onApply).not.toHaveBeenCalled();
      expect(f.u.save).toHaveBeenCalledWith(true);
    } finally { f.close(); }
  });
  it('requires confirmation to delete and restores automatic appearance for assigned profiles', () => {
    const f = fixture('student', true);
    try {
      fireEvent.click(f.view.getByRole('button', { name: '自定义角色' }));
      fireEvent.click(f.view.getByRole('button', { name: /^编辑数学小组长/ }));
      fireEvent.click(f.view.getByRole('button', { name: '删除角色' }));
      expect(f.u.S.settings.characterLibrary).toHaveLength(1);
      fireEvent.click(f.view.getByRole('button', { name: '保留角色' }));
      fireEvent.click(f.view.getByRole('button', { name: '删除角色' }));
      fireEvent.click(f.view.getByRole('button', { name: '确认删除' }));
      expect(f.u.S.settings.characterLibrary).toEqual([]);
      expect(f.original).not.toHaveProperty('characterId');
      expect(f.original.role).toBe('班长');
      expect(f.onApply).toHaveBeenCalledWith('');
    } finally { f.close(); }
  });
});
