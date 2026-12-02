import { describe, expect, it } from 'vitest';
import { reconcileTopics } from './progress-editor';

const old = (id: string, name: string) => ({ id, name, hours:1 });
const entry = (name: string) => ({ name, hours:2 });

describe('teaching progress history', () => {
  it('keeps both historical IDs when two topics have the same title', () => {
    const previous = [old('a','复习'),old('b','练习'),old('c','复习')];
    const result = reconcileTopics(previous,[entry('复习'),entry('复习'),entry('练习')],() => 'new');
    expect(result.topics.map(topic => topic.id)).toEqual(['a','c','b']);
    expect(result.removed).toEqual([]);
  });

  it('renaming the first duplicate keeps the unchanged last duplicate and its own history', () => {
    const previous = [old('a','复习'),old('b','讲评'),old('c','复习')];
    const changed = reconcileTopics(previous,[entry('阶段复习'),entry('讲评'),entry('复习')],() => 'new');
    expect(changed.topics.map(topic => topic.id)).toEqual(['a','b','c']);
    expect(changed.removed).toEqual([]);
  });

  it('preserves an unambiguous renamed topic and reports an ambiguous replacement for confirmation', () => {
    const previous = [old('a','阅读'),old('b','讲评'),old('c','练习')];
    const renamed = reconcileTopics(previous,[entry('阅读'),entry('随堂讲评'),entry('练习')],() => 'new');
    expect(renamed.topics.map(topic => topic.id)).toEqual(['a','b','c']);
    let seq = 0;
    const rewritten = reconcileTopics(previous,[entry('写作'),entry('口语'),entry('练习')],() => 'new'+(++seq));
    expect(rewritten.topics.map(topic => topic.id)).toEqual(['new1','new2','c']);
    expect(rewritten.removed.map(topic => topic.id)).toEqual(['a','b']);
  });
});
