import { bridge, errorMessage } from '../api';
import { action, button } from './classroom-dialogs';
import { loadListeningBook, removeListeningBook, saveListeningBook } from './listening-storage';
import { parseListeningLyrics, readListeningBook, type ListeningBook } from './listening-book';

export const listeningControls =
  '<p class="cm-hint">选择音频和同名 LRC 字幕，或导入整册文件夹。听读资料会保存在本机，新导入的一组将替换上一组。</p>' +
  '<div class="cm-buttons">' + button('audio-files', '导入音频', true) + button('book-folder', '导入课本文件夹') + '</div>' +
  '<input type="file" hidden multiple data-audio-files accept=".mp3,.m4a,.ogg,.wav,.aac,.flac,.webm,.lrc">' +
  '<input type="file" hidden multiple webkitdirectory data-book-folder>' +
  '<div data-book hidden><label class="cm-field"><span data-title></span><select class="inp" aria-label="选择听读课文"></select></label>' +
  '<audio controls preload="metadata" aria-label="课文音频"></audio><div class="cm-listening-lines" aria-label="逐句点读"></div>' +
  '<div class="cm-listening-storage"><span data-storage></span>' + button('remove-book', '移除本机副本') + '</div></div>' +
  '<p class="cm-ink-audio-status" role="status"></p><details class="cm-english-words"><summary>新概念英语配套音频</summary>' +
  '<p>「一书一码」版可扫描书内二维码获取正版音频。</p>' + button('publisher', '外研社说明') + '</details>';

export function mountListening(host: HTMLElement) {
  let current: ListeningBook | undefined;
  let index = 0;
  const audio = host.querySelector('audio')!;
  const select = host.querySelector('select')!;
  const lines = host.querySelector<HTMLElement>('.cm-listening-lines')!;
  const status = host.querySelector<HTMLElement>('[role="status"]')!;
  const bookPanel = host.querySelector<HTMLElement>('[data-book]')!;
  let src: string | undefined, selection = 0, opening = 0, stopAt = Infinity;
  let boundaryTimer: number | undefined;
  function stop() {
    window.clearTimeout(boundaryTimer);
    stopAt = Infinity;
    audio.pause();
  }
  function scheduleSentenceEnd() {
    window.clearTimeout(boundaryTimer);
    if (!Number.isFinite(stopAt) || audio.paused || audio.seeking || audio.playbackRate <= 0) return;
    const left = (stopAt - audio.currentTime) / audio.playbackRate;
    if (left <= .01) stop();
    else boundaryTimer = window.setTimeout(scheduleSentenceEnd, Math.min(left * 1000, 60_000));
  }
  function release() {
    stop();
    if (src) {
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(src);
      src = undefined;
    }
  }
  async function showLesson() {
    const token = ++selection;
    release();
    lines.replaceChildren();
    const lesson = current?.lessons[index];
    if (!lesson) return;
    src = URL.createObjectURL(lesson.audio);
    audio.src = src;
    status.textContent = '';
    if (!lesson.lyrics) return;
    try {
      if (lesson.lyrics.size > 1_000_000) throw Error('字幕文件过大，仍可播放音频。');
      const cues = parseListeningLyrics(await lesson.lyrics.text());
      if (selection !== token) return;
      if (cues.length > 3000) throw Error('字幕行数过多，请按课拆分。');
      if (!cues.length) { status.textContent = '字幕没有可用的时间标记，仍可播放音频。'; return; }
      const rows = document.createDocumentFragment();
      cues.forEach((cue, i) => {
        const row = document.createElement('button');
        row.type = 'button';
        const en = document.createElement('span');
        en.lang = 'en'; en.textContent = cue.english;
        row.append(en);
        if (cue.translation) {
          const zh = document.createElement('small');
          zh.textContent = cue.translation;
          row.append(zh);
        }
        row.onclick = async () => {
          if (selection !== token) return;
          try {
            audio.currentTime = cue.start;
            stopAt = cues[i + 1]?.start ?? Infinity;
            await audio.play();
          } catch (error) {
            if (selection === token && !(error instanceof DOMException && error.name === 'AbortError'))
              status.textContent = '无法播放这句，请检查音频格式和时间标记。';
          }
        };
        rows.append(row);
      });
      lines.replaceChildren(rows);
    } catch (error) {
      if (selection === token) status.textContent = errorMessage(error);
    }
  }
  function showBook() {
    const book = current;
    bookPanel.hidden = !book;
    if (!book) {
      selection++; release(); select.replaceChildren(); lines.replaceChildren();
      return;
    }
    const files = new Set(book.lessons.flatMap(lesson => lesson.lyrics ? [lesson.audio, lesson.lyrics] : [lesson.audio]));
    const bytes = [...files].reduce((sum,file) => sum + file.size, 0);
    const size = bytes < 1024 * 1024 ? Math.ceil(bytes / 1024) + ' KB' : (bytes / 1024 / 1024).toFixed(1) + ' MB';
    host.querySelector<HTMLElement>('[data-storage]')!.textContent = '本机副本 · ' + book.lessons.length + ' 课 · ' + size;
    host.querySelector<HTMLElement>('[data-title]')!.textContent = book.name;
    const options = document.createDocumentFragment();
    for (const lesson of book.lessons) options.append(new Option(lesson.title));
    select.replaceChildren(options);
    select.selectedIndex = index;
    void showLesson();
  }
  function setBusy(busy: boolean) {
    for (const key of ['audio-files', 'book-folder', 'remove-book']) action(host,key).disabled = busy;
  }
  function restoreBook() {
    const token = ++opening;
    setBusy(true);
    void loadListeningBook().then(book => {
      if (token === opening) { current = book; index = 0; showBook(); }
    }).catch(() => {
      if (token === opening) status.textContent = '读取本机听读资料失败，请重新打开英语角再试。';
    }).finally(() => { if (token === opening) setBusy(false); });
  }
  action(host,'remove-book').onclick = async () => {
    const token = ++opening;
    setBusy(true);
    try {
      await removeListeningBook();
      if (token === opening) {
        current = undefined; index = 0; showBook();
        status.textContent = '已移除本机副本。';
      }
    } catch { if (token === opening) status.textContent = '移除失败，请稍后再试。'; }
    finally { if (token === opening) setBusy(false); }
  };
  for (const key of ['audio-files', 'book-folder'] as const) {
    const input = host.querySelector<HTMLInputElement>('[data-' + key + ']')!;
    action(host,key).onclick = () => input.click();
    input.onchange = async () => {
      const files = Array.from(input.files ?? []);
      input.value = '';
      if (!files.length) return;
      const token = ++opening;
      setBusy(true);
      status.textContent = '正在导入本机…';
      try {
        const book = await readListeningBook(files, key === 'book-folder');
        if (token !== opening) return;
        await saveListeningBook(book);
        if (token !== opening) return;
        current = book; index = 0;
        showBook();
      } catch (error) {
        if (token === opening) status.textContent = error instanceof DOMException && error.name === 'QuotaExceededError'
          ? '本机存储空间不足，原有资料已保留。' : '导入未完成。' + errorMessage(error);
      } finally { if (token === opening) setBusy(false); }
    };
  }
  action(host,'publisher').onclick = () => void bridge().openExternal('https://www.fltrp.com/c/2019-08-22/494029.shtml')
    .catch(error => { status.textContent = errorMessage(error); });
  select.onchange = () => { index = select.selectedIndex; void showLesson(); };
  audio.onplaying = audio.onseeked = audio.onratechange = audio.ontimeupdate = scheduleSentenceEnd;
  audio.onpause = () => { window.clearTimeout(boundaryTimer); };
  audio.onerror = () => { if (src && audio.error) status.textContent = '无法读取这段音频，请检查文件或换用 MP3、WAV 格式。'; };
  restoreBook();
  return {stop, close: () => { opening++; selection++; release(); }};
}
