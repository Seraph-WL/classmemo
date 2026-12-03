// macOS also lists sound-effects voices as English. Prefer its ordinary narration voices.
export function localEnglishVoice(voices: SpeechSynthesisVoice[]) {
  const english = voices.filter(voice => voice.localService && /^en(?:[-_]|$)/i.test(voice.lang));
  return english.find(v => v.default) ?? english.find(v => /Samantha|Daniel|Microsoft (?:David|Zira|Mark)|Karen/i.test(v.name)) ?? english[0];
}

// All playback lives on the display. Only the teacher-selected English sentences reach this window.
export function readAloudPlayer(title: string, sentences: string[]) {
  const panel = document.createElement('section');
  panel.className = 'read-aloud-board';
  panel.setAttribute('aria-label', '全班英语领读');
  panel.innerHTML = '<header><h1></h1><span data-position></span></header>' +
    '<div class="read-aloud-prompt"><p data-phase role="status"></p><p data-line lang="en"></p></div>' +
    '<div class="read-aloud-controls"><button data-prev>上一句</button><button data-play></button><button data-next>下一句</button>' +
    '<button data-sound aria-label="示范发音"></button><button data-stop>结束领读</button></div>';
  panel.querySelector('h1')!.textContent = title;
  const label = panel.querySelector<HTMLElement>('[data-phase]')!;
  const line = panel.querySelector<HTMLElement>('[data-line]')!;
  const position = panel.querySelector<HTMLElement>('[data-position]')!;
  const prev = panel.querySelector<HTMLButtonElement>('[data-prev]')!;
  const next = panel.querySelector<HTMLButtonElement>('[data-next]')!;
  const play = panel.querySelector<HTMLButtonElement>('[data-play]')!;
  const sound = panel.querySelector<HTMLButtonElement>('[data-sound]')!;
  const stop = panel.querySelector<HTMLButtonElement>('[data-stop]')!;
  const speech = window.speechSynthesis;
  let index = 0, serial = 0, disposed = false, muted = false, waitingForVoice = false;
  let phase: 'starting' | 'speak' | 'repeat' | 'silent' | 'paused' | 'blocked' | 'done' = 'starting';
  let clock: ReturnType<typeof setTimeout> | undefined;
  let utterance: SpeechSynthesisUtterance | undefined;
  function clear() {
    serial++;
    clearTimeout(clock);
    if (utterance) {
      utterance.onend = utterance.onerror = utterance.onstart = null;
      utterance = undefined;
      speech?.cancel();
    }
  }
  function set(state: typeof phase, message: string) {
    phase = state;
    panel.dataset.phase = state;
    line.textContent = state === 'done' ? '' : sentences[index];
    label.textContent = message;
    position.textContent = (index + 1) + ' / ' + sentences.length;
    prev.disabled = index === 0 || state === 'done';
    next.disabled = index + 1 >= sentences.length || state === 'done';
    stop.disabled = sound.disabled = state === 'done';
    play.textContent = state === 'done' ? '再读一遍' : state === 'paused' ? '继续领读' : state === 'blocked' ? '开始领读' : '暂停';
    sound.textContent = muted ? '开启示范音' : '关闭示范音';
    sound.setAttribute('aria-pressed', String(!muted));
  }
  function finish(natural: boolean) {
    clear();
    set('done', natural ? '本段跟读完成' : '已结束领读');
  }
  function advance() {
    if (index + 1 >= sentences.length) finish(true);
    else { index++; begin(); }
  }
  function delay(fn: () => void, milliseconds: number) {
    clearTimeout(clock);
    const token = serial;
    clock = setTimeout(() => { if (!disposed && serial === token) fn(); }, milliseconds);
  }
  function englishVoice() {
    return speech ? localEnglishVoice(speech.getVoices()) : undefined;
  }
  function begin(waitForVoice = true) {
    clear();
    if (disposed) return;
    const words = sentences[index].split(/\s+/).length;
    const repeatTime = Math.max(2700, 1100 + words * 470);
    const silent = (message: string) => {
      clear();
      set('silent', message);
      delay(advance, repeatTime);
    };
    if (muted) { silent('请全班朗读'); return; }
    const voice = englishVoice();
    if (!voice || !speech || typeof window.SpeechSynthesisUtterance !== 'function') {
      if (speech && waitForVoice && !speech.getVoices().length) {
        set('starting', '正在准备英语语音…');
        delay(() => begin(false), 2700);
      } else {
        waitingForVoice = !!speech && !speech.getVoices().length;
        muted = true;
        silent('本机没有可用的英语语音，请看屏朗读');
      }
      return;
    }
    const token = serial;
    const phrase = new SpeechSynthesisUtterance(sentences[index]);
    phrase.voice = voice;
    phrase.lang = voice.lang;
    phrase.rate = .88;
    utterance = phrase;
    const failed = () => {
      muted = true;
      silent('示范音暂时不可用，请看屏朗读');
    };
    phrase.onstart = () => { if (serial === token) delay(failed, Math.max(12000, words * 1600)); };
    phrase.onend = () => {
      if (serial !== token || disposed) return;
      utterance = undefined;
      set('repeat', '轮到大家跟读');
      delay(advance, repeatTime);
    };
    phrase.onerror = event => {
      if (serial !== token || disposed) return;
      if (event.error === 'not-allowed') {
        clear();
        set('blocked', '点「开始领读」播放示范音');
      } else failed();
    };
    set('speak', '听示范');
    delay(failed, 6000);
    try { speech.speak(phrase); } catch { failed(); }
  }
  function move(delta: number) {
    if (phase === 'done' || index + delta < 0 || index + delta >= sentences.length) return;
    index += delta;
    if (phase === 'paused' || phase === 'blocked') set(phase, label.textContent || '');
    else begin();
  }
  prev.onclick = () => move(-1);
  next.onclick = () => move(1);
  play.onclick = () => {
    if (phase === 'done') { index = 0; begin(); }
    else if (phase === 'paused' || phase === 'blocked') begin();
    else { clear(); set('paused', '已暂停'); }
  };
  stop.onclick = () => finish(false);
  sound.onclick = () => {
    waitingForVoice = false;
    muted = !muted;
    if (phase === 'paused') set('paused', '已暂停');
    else begin();
  };
  const voicesChanged = () => {
    if (disposed || !englishVoice()) return;
    const resume = phase === 'starting' || (waitingForVoice && phase === 'silent');
    if (waitingForVoice) { waitingForVoice = false; muted = false; }
    if (resume) begin();
  };
  speech?.addEventListener('voiceschanged', voicesChanged);
  const dispose = () => {
    disposed = true;
    clear();
    speech?.removeEventListener('voiceschanged', voicesChanged);
    window.removeEventListener('pagehide', dispose);
  };
  window.addEventListener('pagehide', dispose, {once: true});
  begin();
  return { panel, dispose };
}
