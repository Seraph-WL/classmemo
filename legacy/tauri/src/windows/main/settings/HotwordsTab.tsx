import { useState, useEffect, useRef, type ClipboardEvent } from "react";
import { cmd, onEvent } from "../../../lib/ipc";
import type { HotwordGroup } from "../../../lib/ipc";
import { commitFromInput, commitPaste } from "../../../lib/hotwords";
import { engineDisplayName, supportsHotwords } from "../../../lib/engineCaps";

/**
 * 热词库设置:pixel-copy 自设计原型——标签墙群卡:组名 / 词数 chip / 启停开关 / 删除按钮,词表
 * 逐词 chip(× 删除)+ 行内输入框自动分词(空格/逗号/顿号/分号/斜杠,边输
 * 入边提交,Enter 冲刷剩余尾段,详见 `src/lib/hotwords.ts` 的
 * `commitFromInput`,分词规则与 Rust `hotwords::split_words` 双边单测锁定
 * 一致)。
 *
 * 与原型的一处刻意差异:`#st-hot` 顶部原有一张只读的「三年级英语 2 班 ·
 * 名单热词」卡,那是「班级名单自动组」功能上线后才会真实存在的数据
 * (204 个学生姓名/别名之类的示例纯属原型静态演示,本项目目前没有班级功能,
 * 也没有任何代码会产出 `readonly: true` 的组)。渲染一张假卡片会误导用户
 * 以为已经有这个功能,因此这里换成一条更 subtle 的占位提示——真到该功能
 * 上线,后端往 `hotword_groups` 里塞一个 `readonly: true` 的组即可直接接上
 * 现有 UI(下面的渲染逻辑已经按 `readonly` 做了防御性分支:隐藏删除按钮/
 * 词 × 删除/输入框)。
 *
 * 保存策略(「debounced save (~500ms after last edit) + immediate
 * save on switch/delete/create」):
 * - 启停开关 / 删除词组 / 删除单词 / 新建组命名确认:都是离散的一次性点击
 *   操作,立即落盘(`persistNow`)。
 * - 输入框边打字边分词提交(`commitFromInput` 产出的新词):可能在一次粘贴/
 *   连续打字里短时间触发很多次,这里防抖 500ms 合并落盘(`persistDebounced`),
 *   避免每提交一个词就打一次后端往返。
 *
 * 「新建热词组」的先命名流程(镜像原型 `addHotGroup`/`nameGroup`):新组以
 * `name: ""` 的瞬时本地态加入 `groups`(还没写回后端——`persistNow`/
 * `persistDebounced` 见到任何 `name` 为空串的组都会跳过落盘,后端校验也会
 * 拒绝空名字),词表输入框保持 disabled、占位符提示「先给词组命名」;命名
 * 输入框回车后 `confirmName` 落实名称(留空回落"未命名词组",同原型
 * `nameGroup` 的 `v=inp.value.trim()||'未命名词组'`)并首次真正落盘,随后
 * 词表输入框才启用。
 *
 * - 粘贴收尾:词表输入框的 onPaste 全量提交粘贴文本里的全部词(含最后
 *   一个),打字路径(onWordInput/onWordEnter)不受影响——两种意图不同,
 *   分词逻辑见 lib/hotwords.ts 的 commitPaste vs commitFromInput。
 * - 引擎不支持热词提示条:页顶按当前 asr_engine 是否支持热词(矩阵
 *   来自与 AsrTab 共享的 lib/engineCaps.ts,不在本文件重复定义)显示一条
 *   .hint-card;asr_engine 随 settings:changed 事件(set_asr_engine 命令
 *   广播)实时更新,同时 mount 时从 get_config 读一次初始值。
 */
export default function HotwordsTab() {
  const [loaded, setLoaded] = useState(false);
  const [groups, setGroups] = useState<HotwordGroup[]>([]);
  const [nameDrafts, setNameDrafts] = useState<Record<string, string>>({});
  const [wordInputs, setWordInputs] = useState<Record<string, string>>({});
  const [fadingIds, setFadingIds] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState("");
  const [engine, setEngine] = useState("doubao");
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    cmd.getConfig().then((c) => {
      setGroups(c.hotword_groups);
      setEngine(c.asr_engine);
      setLoaded(true);
    });
    const unsub = onEvent<{ asr_engine?: string }>("settings:changed", (p) => {
      if (typeof p.asr_engine === "string") setEngine(p.asr_engine);
    });
    return () => {
      unsub.then((fn) => fn()).catch(() => {});
    };
  }, []);

  function flash(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast(""), 1600);
  }

  /** 命名未确认的新组(`name` 为空串)绝不落盘——后端 `save_hotword_groups`
   * 也会拒绝空名字,这里提前跳过是避免每次编辑那张"正在命名"的卡片时都打
   * 一次注定失败的往返。 */
  function persistNow(list: HotwordGroup[]) {
    if (list.some((g) => g.name.trim() === "")) return;
    // 同 LlmTab.tsx 的 saveNow——清掉还挂着的
    // 防抖定时器,否则 toggleEnabled/deleteGroup/deleteWord/confirmName 的
    // 立即保存之后,前一次 onWordInput/onWordEnter 留下的 500ms 定时器仍会
    // 触发,用旧 list 把刚保存的新状态覆盖回去。
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    cmd
      .saveHotwordGroups(list)
      .then(() => flash("已保存"))
      .catch((e) => flash(`保存失败:${String(e)}`));
  }

  function persistDebounced(list: HotwordGroup[]) {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => persistNow(list), 500);
  }

  function isUnnamed(g: HotwordGroup): boolean {
    return g.name.trim() === "";
  }

  function toggleEnabled(id: string) {
    setGroups((prev) => {
      const next = prev.map((g) => (g.id === id ? { ...g, enabled: !g.enabled } : g));
      persistNow(next);
      return next;
    });
  }

  function deleteGroup(id: string) {
    const g = groups.find((x) => x.id === id);
    if (!g) return;
    if (isUnnamed(g)) {
      // 还在命名阶段,从未落盘过,本地移除即可,不必调用后端。
      setGroups((prev) => prev.filter((x) => x.id !== id));
      setNameDrafts((prev) => {
        const { [id]: _drop, ...rest } = prev;
        return rest;
      });
      return;
    }
    // 镜像原型 delGroup():渐隐 300ms 后再真正移除 + 落盘。
    setFadingIds((prev) => new Set(prev).add(id));
    window.setTimeout(() => {
      setGroups((prev) => {
        const next = prev.filter((x) => x.id !== id);
        persistNow(next);
        return next;
      });
      setFadingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      flash("已删除该热词组");
    }, 300);
  }

  function deleteWord(id: string, word: string) {
    setGroups((prev) => {
      const next = prev.map((g) => (g.id === id ? { ...g, words: g.words.filter((w) => w !== word) } : g));
      persistNow(next);
      return next;
    });
  }

  // 刻意比原型更严格——原型 `commitWords` 允许
  // 同一组内出现重复词,这里 dedup(`!out.includes(w)`)防止用户反复粘贴/
  // 连续触发导致同一个热词在词表里重复挂多份 chip(功能上无收益,纯粹是
  // 视觉噪音 + 无意义占用存储)。`hotwords.ts` 文件只有 `splitWords`/
  // `commitFromInput` 两个纯函数,`dedupAppend` 实际定义在这里
  // (HotwordsTab.tsx)——注释按实际代码位置放。
  function dedupAppend(existing: string[], toAdd: string[]): string[] {
    const out = [...existing];
    for (const w of toAdd) if (!out.includes(w)) out.push(w);
    return out;
  }

  /** `oninput`:边输入边按分隔符提交已完成的词,未完成的尾段留在输入框里
   * (`commitFromInput(_, false)`)。 */
  function onWordInput(id: string, raw: string) {
    const { words, rest } = commitFromInput(raw, false);
    setWordInputs((prev) => ({ ...prev, [id]: rest }));
    if (words.length === 0) return;
    setGroups((prev) => {
      const next = prev.map((g) => (g.id === id ? { ...g, words: dedupAppend(g.words, words) } : g));
      persistDebounced(next);
      return next;
    });
  }

  /** Enter:把输入框剩余内容也一并冲刷成词(`commitFromInput(_, true)`)。 */
  function onWordEnter(id: string) {
    const raw = wordInputs[id] ?? "";
    if (!raw.trim()) return;
    const { words } = commitFromInput(raw, true);
    setWordInputs((prev) => ({ ...prev, [id]: "" }));
    if (words.length === 0) return;
    setGroups((prev) => {
      const next = prev.map((g) => (g.id === id ? { ...g, words: dedupAppend(g.words, words) } : g));
      persistDebounced(next);
      return next;
    });
  }

  /** 粘贴收尾:粘贴内容天然完整,一次性全量提交(含最后一个词),不像
   * 打字那样把最后一段留在输入框里等分隔符/Enter——`preventDefault` 是因为
   * 我们要按 `commitPaste`(flushAll 语义)完全接管这段文本的分词,而不是
   * 让浏览器把它原样插入输入框、再触发 `onChange`/`onWordInput` 走打字路径。
   * 只处理剪贴板文本本身,不与输入框里已存在的未提交尾段合并——那段尾段
   * 保持原样,仍按打字规则等待后续输入。 */
  function onWordPaste(id: string, e: ClipboardEvent<HTMLInputElement>) {
    const pasted = e.clipboardData.getData("text");
    if (!pasted) return;
    e.preventDefault();
    const words = commitPaste(pasted);
    if (words.length === 0) return;
    setGroups((prev) => {
      const next = prev.map((g) => (g.id === id ? { ...g, words: dedupAppend(g.words, words) } : g));
      persistDebounced(next);
      return next;
    });
  }

  function addGroup() {
    const id = crypto.randomUUID();
    setGroups((prev) => [...prev, { id, name: "", enabled: true, words: [], readonly: false }]);
    setNameDrafts((prev) => ({ ...prev, [id]: "" }));
    setWordInputs((prev) => ({ ...prev, [id]: "" }));
  }

  function confirmName(id: string) {
    const name = (nameDrafts[id] ?? "").trim() || "未命名词组";
    setGroups((prev) => {
      const next = prev.map((g) => (g.id === id ? { ...g, name } : g));
      persistNow(next);
      return next;
    });
    setNameDrafts((prev) => {
      const { [id]: _drop, ...rest } = prev;
      return rest;
    });
  }

  if (!loaded) {
    return <div style={{ padding: 8, color: "var(--ink-3)", fontSize: 13 }}>加载中…</div>;
  }

  return (
    <div>
      <p style={{ fontSize: 13, color: "var(--ink-2)", lineHeight: 1.8, marginBottom: 4 }}>
        教「耳朵」认识你的学生和常用词:开启的词组识别时自动传给引擎,人名不再写错。
      </p>

      {!supportsHotwords(engine) && (
        <div className="hint-card" style={{ marginTop: 8 }}>
          当前引擎「{engineDisplayName(engine)}」不支持热词,热词暂不会影响识别结果;识别后的人名纠错将由
          后续的学生匹配兜底。
        </div>
      )}

      <div className="sec-label" style={{ marginTop: 8 }}>
        热词组
        <button type="button" className="mini-btn" onClick={addGroup}>
          ＋ 新建热词组
        </button>
      </div>

      <div className="hot-group-note">班级名单热词组将在班级功能上线后自动出现</div>

      {groups.map((g) => {
        const unnamed = isUnnamed(g);
        return (
          <div className="hot-group" key={g.id} style={{ opacity: fadingIds.has(g.id) ? 0 : 1 }}>
            <div className="hg-h">
              {unnamed ? (
                <input
                  className="hg-name-in"
                  autoFocus
                  placeholder="词组名称,回车确认"
                  value={nameDrafts[g.id] ?? ""}
                  onChange={(e) => setNameDrafts((prev) => ({ ...prev, [g.id]: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      confirmName(g.id);
                    }
                  }}
                />
              ) : (
                <span className="hg-name">{g.name}</span>
              )}
              {g.readonly && <span className="chip tag">自动生成 · 只读</span>}
              {!unnamed && !g.readonly && <span className="chip plain cnt-chip">{g.words.length} 词</span>}
              <button
                type="button"
                className={`sw${g.enabled ? " on" : ""}`}
                style={{ marginLeft: "auto" }}
                onClick={() => toggleEnabled(g.id)}
                aria-pressed={g.enabled}
                aria-label={`${g.name || "该词组"} 启用/停用`}
                title="启用/停用"
              />
              {!g.readonly && (
                <button type="button" className="mini-btn danger" onClick={() => deleteGroup(g.id)}>
                  删除
                </button>
              )}
            </div>
            <div className="hot-words">
              {g.words.map((w) => (
                <span className="chip plain word" key={w}>
                  {w}
                  {!g.readonly && (
                    <b onClick={() => deleteWord(g.id, w)} title={`删除「${w}」`}>
                      ×
                    </b>
                  )}
                </span>
              ))}
              {!g.readonly && (
                <input
                  className="word-in"
                  placeholder={unnamed ? "先给词组命名" : "输入热词,空格/逗号分隔可一次加多个"}
                  disabled={unnamed}
                  value={wordInputs[g.id] ?? ""}
                  onChange={(e) => onWordInput(g.id, e.target.value)}
                  onPaste={(e) => onWordPaste(g.id, e)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      onWordEnter(g.id);
                    }
                  }}
                />
              )}
            </div>
          </div>
        );
      })}

      <div className="hint-card">
        <b>生效方式</b> —— 云端引擎:随请求传入热词表;本地引擎:支持热词的模型(Zipformer / FunASR /
        Qwen3)直接增强,不支持的(SenseVoice)在 AI 整理阶段兜底纠错。
      </div>

      {toast && (
        <div
          style={{
            position: "fixed",
            left: "50%",
            bottom: 28,
            transform: "translateX(-50%)",
            background: "var(--toast-bg)",
            color: "#F2F0E9",
            fontSize: 13,
            borderRadius: 10,
            padding: "10px 18px",
            zIndex: 60,
            boxShadow: "0 6px 20px rgba(0,0,0,.2)",
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}
