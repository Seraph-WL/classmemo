export type ListeningLesson = { title: string; audio: File; lyrics?: File };
export type ListeningBook = { name: string; lessons: ListeningLesson[] };
type Unit = { title?: unknown; filename?: unknown };

const audioPattern = /\.(mp3|m4a|ogg|wav|aac|flac|webm)$/i;
const stem = (name: string) => name.replace(/\.[^./]+$/, '');

export async function readListeningBook(files: File[], directory: boolean): Promise<ListeningBook> {
  const relative = (file: File) => directory ? file.webkitRelativePath.split('/').slice(1).join('/') : file.name;
  const byPath = new Map(files.map(file => [relative(file), file]));
  const folder = files[0]?.webkitRelativePath.split('/')[0];
  const manifest = directory && byPath.get('book.json');
  if (manifest) {
    if (manifest.size > 2_000_000) throw Error('课本目录过大，请按册打开。');
    let book;
    try { book = JSON.parse((await manifest.text()).replace(/^\uFEFF/, '')); }
    catch { throw Error('book.json 格式有误，请检查课本目录。'); }
    if (!Array.isArray(book?.units)) throw Error('book.json 缺少 units 课文目录。');
    const lessons: ListeningLesson[] = [];
    for (const unit of book.units as Unit[]) {
      if (!unit || typeof unit.filename !== 'string') continue;
      const audio = byPath.get(unit.filename + '.mp3');
      if (audio) lessons.push({ title: typeof unit.title === 'string' && unit.title.trim() ? unit.title : unit.filename,
        audio, lyrics: byPath.get(unit.filename + '.lrc') });
    }
    if (!lessons.length) throw Error('目录里的课文都缺少对应的 MP3，请检查文件夹。');
    return { name: [typeof book.name === 'string' ? book.name : folder, typeof book.level === 'string' ? book.level : undefined].filter(Boolean).join(' · '), lessons };
  }
  const lyricsByStem = new Map(files.filter(file => /\.lrc$/i.test(file.name)).map(file => [stem(relative(file)), file]));
  const lessons = files.filter(file => audioPattern.test(file.name))
    .sort((a,b) => relative(a).localeCompare(relative(b), 'zh-CN', {numeric:true}))
    .map(audio => ({ title: stem(audio.name), audio, lyrics:lyricsByStem.get(stem(relative(audio))) }));
  if (!lessons.length) throw Error('请选择音频文件。LRC 字幕可与同名音频一起打开。');
  return { name: directory && folder ? folder : '本地音频', lessons };
}

export function parseListeningLyrics(text: string) {
  const cues: {start:number; english:string; translation:string}[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const match = /^\[(\d+):([0-5]\d)(?:\.(\d{1,3}))?\](.*)$/.exec(raw.trim());
    if (!match) continue;
    const start = Number(match[1]) * 60 + Number(match[2]) + Number('0.' + (match[3] ?? '0'));
    const [english, ...translation] = match[4].split('|');
    if (Number.isFinite(start) && english.trim()) cues.push({start, english:english.trim(), translation:translation.join('|').trim()});
  }
  return cues.sort((a,b) => a.start - b.start);
}
