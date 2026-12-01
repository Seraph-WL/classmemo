// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseListeningLyrics, readListeningBook } from './listening-book';

function file(path: string, contents = '') {
  const f = new File([contents], path.split('/').at(-1)!);
  Object.defineProperty(f, 'webkitRelativePath', { value: 'My Book/' + path });
  return f;
}
describe('local listening books', () => {
  it('follows manifest order and pairs only audio and subtitles in the selected book', async () => {
    const a = file('lessons/02.mp3'), b = file('01.mp3'), lyrics = file('lessons/02.lrc');
    const manifest = file('book.json', JSON.stringify({name:'Conversation', level:'1', units:[
      {title:'Library',filename:'lessons/02'}, {filename:'01'}, {filename:'https://elsewhere.example/external'},
    ]}));
    const book = await readListeningBook([b, lyrics, manifest, a],true);
    expect(book).toEqual({name:'Conversation · 1',lessons:[{title:'Library',audio:a,lyrics},{title:'01',audio:b,lyrics:undefined}]});
  });
  it('opens teacher audio with optional same-name subtitles and sorts lesson numbers naturally', async () => {
    const a = file('10.mp3'), lyrics = file('2.LRC'), b = file('2.wav');
    const book = await readListeningBook([a,lyrics,b],false);
    expect(book.lessons).toEqual([{title:'2',audio:b,lyrics},{title:'10',audio:a,lyrics:undefined}]);
    await expect(readListeningBook([lyrics],false)).rejects.toThrow('音频');
  });
  it('handles bilingual and English-only timestamps and ignores non-cues', () => {
    expect(parseListeningLyrics('# credit\n[ti:book]\n[00:03.456]Another day. | 新的一天。\n[00:01.20]Hello!\n[99:90.8]x')).toEqual([
      {start:1.2,english:'Hello!',translation:''},{start:3.456,english:'Another day.',translation:'新的一天。'},
    ]);
  });
});
