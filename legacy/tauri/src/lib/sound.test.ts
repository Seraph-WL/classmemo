import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `sound.ts` 之前完全没有单测(`资产/加载失败一律回退内置
 * 合成音"这条安全网从未被 vitest 覆盖过)。这里补两类分支:
 *
 * 1. `resolveCustomSoundUrl`(已导出,见 `sound.ts` 注释)——纯粹的路径
 *    解析逻辑,mock `cmd.getDataPaths`/`@tauri-apps/api/path` 的 `join`/
 *    `@tauri-apps/api/core` 的 `convertFileSrc` 三个 Tauri 依赖即可,不需要
 *    真实 DOM。
 * 2. `initRecordingSoundCues` 的回退路径——mock 全局 `Audio`/`AudioContext`
 *    构造函数(不依赖 jsdom:这两个都只是"全局构造函数",在 vitest 默认的
 *    node 环境里用 `vi.stubGlobal` 挂一个假实现即可,不需要引入 jsdom 这个
 *    新依赖/改 vitest 环境配置),验证:
 *    - 完全没有配置自定义音效时直接走内置 beep();
 *    - 配置了自定义音效但 `.play()` 被拒绝(浏览器策略/文件损坏)时同样
 *      回退到内置 beep(),而不是安静地什么声音都不播。
 *
 * 每个 test 都 `vi.resetModules()` 后动态 `import("./sound")`:模块内
 * `configPrimed`/`customAudio` 是模块级可变单例,不这样做的话第二个测试
 * 会复用第一个测试已经 prime 过的状态,产生跨用例污染。
 */

const getDataPathsMock = vi.fn();
const getConfigMock = vi.fn();
const onEventMock = vi.fn();
const joinMock = vi.fn((...parts: string[]) => Promise.resolve(parts.join("/")));
const convertFileSrcMock = vi.fn((path: string) => `asset://localhost/${path}`);

vi.mock("./ipc", () => ({
  cmd: {
    getDataPaths: () => getDataPathsMock(),
    getConfig: () => getConfigMock(),
  },
  onEvent: (name: string, cb: (payload: unknown) => void) => onEventMock(name, cb),
}));

vi.mock("@tauri-apps/api/path", () => ({
  join: (...parts: string[]) => joinMock(...parts),
}));

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => convertFileSrcMock(path),
}));

beforeEach(() => {
  vi.resetModules();
  getDataPathsMock.mockReset();
  getConfigMock.mockReset();
  onEventMock.mockReset().mockResolvedValue(() => {});
  joinMock.mockClear();
  convertFileSrcMock.mockClear();
});

describe("resolveCustomSoundUrl", () => {
  it("returns null immediately for an empty filename, without calling getDataPaths", async () => {
    const { resolveCustomSoundUrl } = await import("./sound");
    const result = await resolveCustomSoundUrl("");
    expect(result).toBeNull();
    expect(getDataPathsMock).not.toHaveBeenCalled();
  });

  it("joins config_dir/sounds/<filename> and converts it to an asset:// url", async () => {
    getDataPathsMock.mockResolvedValue({
      config_dir: "/Users/x/Library/Application Support/classmemo",
      models_dir: "/Users/x/Library/Application Support/classmemo/models",
      logs_dir: "/Users/x/Library/Application Support/classmemo/logs",
    });
    const { resolveCustomSoundUrl } = await import("./sound");

    const result = await resolveCustomSoundUrl("custom.wav");

    expect(joinMock).toHaveBeenCalledWith(
      "/Users/x/Library/Application Support/classmemo",
      "sounds",
      "custom.wav",
    );
    expect(convertFileSrcMock).toHaveBeenCalledWith(
      "/Users/x/Library/Application Support/classmemo/sounds/custom.wav",
    );
    expect(result).toBe(
      "asset://localhost//Users/x/Library/Application Support/classmemo/sounds/custom.wav",
    );
  });

  it("falls back to null when getDataPaths (the IPC round-trip) rejects", async () => {
    getDataPathsMock.mockRejectedValue(new Error("ipc unavailable"));
    const { resolveCustomSoundUrl } = await import("./sound");

    await expect(resolveCustomSoundUrl("custom.wav")).resolves.toBeNull();
  });

  it("falls back to null when join() rejects", async () => {
    getDataPathsMock.mockResolvedValue({ config_dir: "/x", models_dir: "/y", logs_dir: "/z" });
    joinMock.mockRejectedValueOnce(new Error("bad path segment"));
    const { resolveCustomSoundUrl } = await import("./sound");

    await expect(resolveCustomSoundUrl("custom.wav")).resolves.toBeNull();
  });
});

describe("initRecordingSoundCues fallback path", () => {
  class MockOscillator {
    type = "";
    frequency = { value: 0 };
    start = vi.fn();
    stop = vi.fn();
    connect = vi.fn();
  }
  class MockGain {
    gain = { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() };
    connect = vi.fn();
  }
  class MockAudioContext {
    state = "running";
    currentTime = 0;
    destination = {};
    resume = vi.fn();
    createOscillator = vi.fn(() => new MockOscillator());
    createGain = vi.fn(() => new MockGain());
    constructor() {
      audioCtxInstances.push(this);
    }
  }
  class MockAudio {
    playMock = vi.fn();
    currentTime = 0;
    constructor(public src: string) {
      audioInstances.push(this);
    }
    play() {
      return this.playMock();
    }
  }

  let audioInstances: MockAudio[];
  let audioCtxInstances: MockAudioContext[];
  let recorderStateCallback: ((p: { state: string }) => void) | undefined;

  beforeEach(() => {
    audioInstances = [];
    audioCtxInstances = [];
    recorderStateCallback = undefined;
    vi.stubGlobal("AudioContext", MockAudioContext);
    vi.stubGlobal("Audio", MockAudio);
    onEventMock.mockImplementation((name: string, cb: (p: { state: string }) => void) => {
      if (name === "recorder:state") recorderStateCallback = cb;
      return Promise.resolve(() => {});
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("beeps at the built-in tones when no custom sound is configured", async () => {
    getConfigMock.mockResolvedValue({ play_sounds: true, custom_sound_file: "" });
    const { initRecordingSoundCues } = await import("./sound");

    await initRecordingSoundCues();
    await vi.waitFor(() => expect(recorderStateCallback).toBeTypeOf("function"));

    recorderStateCallback!({ state: "recording" });
    expect(audioCtxInstances).toHaveLength(1);
    const ctx = audioCtxInstances[0]!;
    expect(ctx.createOscillator).toHaveBeenCalledTimes(1);
    const startOsc = ctx.createOscillator.mock.results[0]!.value as MockOscillator;
    expect(startOsc.frequency.value).toBe(880);
    expect(startOsc.start).toHaveBeenCalledTimes(1);

    recorderStateCallback!({ state: "idle" });
    expect(ctx.createOscillator).toHaveBeenCalledTimes(2);
    const stopOsc = ctx.createOscillator.mock.results[1]!.value as MockOscillator;
    expect(stopOsc.frequency.value).toBe(520);
  });

  it("falls back to beep() when the configured custom sound's play() is rejected", async () => {
    getConfigMock.mockResolvedValue({ play_sounds: true, custom_sound_file: "custom.wav" });
    getDataPathsMock.mockResolvedValue({ config_dir: "/cfg", models_dir: "/m", logs_dir: "/l" });
    const { initRecordingSoundCues } = await import("./sound");

    await initRecordingSoundCues();
    await vi.waitFor(() => expect(audioInstances).toHaveLength(1));
    audioInstances[0]!.playMock.mockReturnValue(Promise.reject(new Error("blocked by autoplay policy")));
    await vi.waitFor(() => expect(recorderStateCallback).toBeTypeOf("function"));

    recorderStateCallback!({ state: "recording" });
    // customAudio.play() 拒绝是异步的,fallbackBeep 在 .catch() 回调里才触发。
    await vi.waitFor(() => expect(audioCtxInstances).toHaveLength(1));
    const ctx = audioCtxInstances[0]!;
    await vi.waitFor(() => expect(ctx.createOscillator).toHaveBeenCalledTimes(1));
    const osc = ctx.createOscillator.mock.results[0]!.value as MockOscillator;
    expect(osc.frequency.value).toBe(880);
    expect(osc.start).toHaveBeenCalledTimes(1);
  });

  it("does not beep at all when play_sounds is off", async () => {
    getConfigMock.mockResolvedValue({ play_sounds: false, custom_sound_file: "" });
    const { initRecordingSoundCues } = await import("./sound");

    await initRecordingSoundCues();
    await vi.waitFor(() => expect(recorderStateCallback).toBeTypeOf("function"));

    recorderStateCallback!({ state: "recording" });
    expect(audioCtxInstances).toHaveLength(0);
  });
});

describe("primeSoundSettings / playSaveSuccessSound", () => {
  class MockOscillator {
    type = "";
    frequency = { value: 0 };
    start = vi.fn();
    stop = vi.fn();
    connect = vi.fn();
  }
  class MockGain {
    gain = { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() };
    connect = vi.fn();
  }
  class MockAudioContext {
    state = "running";
    currentTime = 0;
    destination = {};
    resume = vi.fn();
    createOscillator = vi.fn(() => new MockOscillator());
    createGain = vi.fn(() => new MockGain());
    constructor() {
      audioCtxInstances.push(this);
    }
  }

  let audioCtxInstances: MockAudioContext[];

  beforeEach(() => {
    audioCtxInstances = [];
    vi.stubGlobal("AudioContext", MockAudioContext);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("plays two ascending tones (660Hz then 990Hz) once play_sounds resolves to true", async () => {
    getConfigMock.mockResolvedValue({ play_sounds: true, custom_sound_file: "" });
    const { primeSoundSettings, playSaveSuccessSound } = await import("./sound");

    primeSoundSettings();
    await vi.waitFor(() => expect(getConfigMock).toHaveBeenCalledTimes(1));
    // getConfig().then() 回调落地 playSounds 需要一个微任务 tick。
    await Promise.resolve();
    await Promise.resolve();

    playSaveSuccessSound();
    expect(audioCtxInstances).toHaveLength(1);
    const ctx = audioCtxInstances[0]!;
    const first = ctx.createOscillator.mock.results[0]!.value as MockOscillator;
    expect(first.frequency.value).toBe(660);

    await vi.waitFor(() => expect(ctx.createOscillator).toHaveBeenCalledTimes(2));
    const second = ctx.createOscillator.mock.results[1]!.value as MockOscillator;
    expect(second.frequency.value).toBe(990);
  });

  it("does not beep when play_sounds resolves to false", async () => {
    getConfigMock.mockResolvedValue({ play_sounds: false, custom_sound_file: "" });
    const { primeSoundSettings, playSaveSuccessSound } = await import("./sound");

    primeSoundSettings();
    await vi.waitFor(() => expect(getConfigMock).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    await Promise.resolve();

    playSaveSuccessSound();
    expect(audioCtxInstances).toHaveLength(0);
  });

  it("primes config on its own even if the caller forgot to call primeSoundSettings first", async () => {
    getConfigMock.mockResolvedValue({ play_sounds: true, custom_sound_file: "" });
    const { playSaveSuccessSound } = await import("./sound");

    // 没有显式调用 primeSoundSettings():playSaveSuccessSound 自己兜底一次
    // primeConfig(),不会永远读到模块级默认值。
    playSaveSuccessSound();
    await vi.waitFor(() => expect(getConfigMock).toHaveBeenCalledTimes(1));
  });

  it("shares the same configPrimed guard as initRecordingSoundCues: getConfig only fires once", async () => {
    getConfigMock.mockResolvedValue({ play_sounds: true, custom_sound_file: "" });
    const { primeSoundSettings, initRecordingSoundCues } = await import("./sound");

    primeSoundSettings();
    await initRecordingSoundCues();

    expect(getConfigMock).toHaveBeenCalledTimes(1);
  });
});
