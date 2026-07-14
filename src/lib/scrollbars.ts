/**
 * 通用 overlay 滚动条(样式配套 src/scrollbars.css,main.tsx 全窗口
 * 引入一次)。
 *
 * 为什么不是 ::-webkit-scrollbar 方案:WKWebView 对自定义滚动条伪元素的
 * 样式解析是"惰性缓存"的——类增删/:hover 变化不触发重绘;真实滚动会
 * 重绘但用的是旧样式;用 overflow 往返强制重建滚动条后自定义样式又整体
 * 失效。三种路径实测都无法同时满足验收红线
 * "默认隐藏 / 滚动或悬停出现 / 鼠标挪开且停止滚动后消失"。
 *
 * 因此:native 滚动条一律隐藏(css 里 ::-webkit-scrollbar display:none,
 * 内容占满全宽,真 overlay),由本模块为"正在滚动或被悬停的滚动容器"
 * 挂一个 fixed 定位的自绘拇指:
 *   - 滚动或指针进入容器 → 拇指淡入;
 *   - 停止滚动 800ms 且指针不在容器上 → 拇指淡出(指针悬停期间每 250ms
 *     复查,离开后自然走淡出分支)——"鼠标挪开了还显示"在此路径上被
 *     结构性消灭;
 *   - 拇指只在内容真正超高时创建(scrollHeight > clientHeight,原生语义);
 *   - 拇指可拖拽滚动,悬停/拖拽时加深;
 *   - 颜色基于 var(--ink-3),两主题自动跟随(拇指是宿主文档里的普通 div,
 *     正常参与 CSS 变量解析)。
 *
 * document 级 capture 监听(scroll 不冒泡但捕获可截获),任何 overflow:auto
 * 容器 / textarea 无需逐个接线,四个窗口通用。仅支持纵向(应用内没有横向
 * 滚动容器)。
 *
 * 孤儿拇指清理:此前 cleanup 只挂在 scheduleHide 的
 * 定时器回调里——淡出播完、定时器触发过一次之后就再没有任何定时器存活;
 * 若宿主此后才被卸载(如 PanelWindow 的 textarea 每次识别用 key={final}
 * 强制重建),它的 .sb-thumb div 再没有任何回收路径,常驻 tray 的进程会
 * 越攒越多。用单例 MutationObserver 兜底:document.body 子树任意结构
 * 变化都触发一次全量核对,isConnected 为 false 的宿主立刻摘除拇指——不
 * 依赖"恰好有定时器在跑"。
 */
const HIDE_DELAY_MS = 800;
const HOVER_RECHECK_MS = 250;
const MIN_THUMB_PX = 32;

type ThumbState = {
  node: HTMLDivElement;
  timer: number;
  dragging: boolean;
};

export function initScrollbarFade(): void {
  // 用 Map(非 WeakMap)是有意为之:孤儿清理需要遍历当前所有挂了拇指的
  // 宿主逐一核对 isConnected,WeakMap 不可枚举做不到;条目仅在拇指创建/
  // 摘除时增删,规模等于同时可见的滚动容器数(个位数),无内存顾虑。
  const thumbs = new Map<Element, ThumbState>();

  const isScrollHost = (el: Element): boolean => {
    if (el.scrollHeight - el.clientHeight <= 1) return false;
    if (el === document.scrollingElement) return true;
    const s = getComputedStyle(el);
    return /auto|scroll/.test(s.overflowY);
  };

  /** 按宿主当前几何/滚动位置摆放拇指(fixed 坐标系)。 */
  const layout = (host: Element, t: ThumbState) => {
    const r = host.getBoundingClientRect();
    const track = r.height;
    const h = Math.max(MIN_THUMB_PX, (host.clientHeight / host.scrollHeight) * track);
    const maxTop = track - h;
    const denom = host.scrollHeight - host.clientHeight;
    const top = r.top + (denom > 0 ? (host.scrollTop / denom) * maxTop : 0);
    const st = t.node.style;
    st.top = `${top + 2}px`;
    st.height = `${Math.max(16, h - 4)}px`;
    st.left = `${r.right - 8}px`;
  };

  /** 摘除一个宿主的拇指:清定时器 + 移出 DOM + 移出登记表,三处缺一不可。 */
  const removeThumb = (host: Element, t: ThumbState) => {
    window.clearTimeout(t.timer);
    t.node.remove();
    thumbs.delete(host);
  };

  const ensureThumb = (host: Element): ThumbState => {
    let t = thumbs.get(host);
    if (t) return t;
    const node = document.createElement("div");
    node.className = "sb-thumb";
    document.body.appendChild(node);
    t = { node, timer: 0, dragging: false };
    thumbs.set(host, t);

    // 拇指拖拽 = 按比例滚动宿主(pointer capture,move 不丢)。
    node.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const startY = e.clientY;
      const startScroll = (host as HTMLElement).scrollTop;
      const r = host.getBoundingClientRect();
      const ratio =
        (host.scrollHeight - host.clientHeight) /
        Math.max(1, r.height - Math.max(MIN_THUMB_PX, (host.clientHeight / host.scrollHeight) * r.height));
      t!.dragging = true;
      node.classList.add("dragging");
      node.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => {
        (host as HTMLElement).scrollTop = startScroll + (ev.clientY - startY) * ratio;
      };
      // pointerup(正常松手)和 pointercancel(系统中断,如钥匙串弹窗抢走
      // 指针)必须走同一套清理——只挂 pointerup 的话,系统一发 cancel,
      // dragging 就永远卡 true(拇指再也不淡出)且 move/end 监听器全部
      // 残留在 node 上越挂越多。
      const end = () => {
        t!.dragging = false;
        node.classList.remove("dragging");
        node.removeEventListener("pointermove", move);
        node.removeEventListener("pointerup", end);
        node.removeEventListener("pointercancel", end);
        scheduleHide(host, HIDE_DELAY_MS);
      };
      node.addEventListener("pointermove", move);
      node.addEventListener("pointerup", end);
      node.addEventListener("pointercancel", end);
    });
    return t;
  };

  const hide = (host: Element) => {
    const t = thumbs.get(host);
    if (!t) return;
    t.node.classList.remove("show"); // opacity 过渡淡出
  };

  const scheduleHide = (host: Element, delay: number) => {
    const t = thumbs.get(host);
    if (!t) return;
    window.clearTimeout(t.timer);
    t.timer = window.setTimeout(() => {
      if (!host.isConnected) {
        removeThumb(host, t);
        return;
      }
      // 指针仍悬停在宿主或拇指上 / 正在拖拽:保持可见,稍后复查。
      if (t.dragging || host.matches(":hover") || t.node.matches(":hover")) {
        scheduleHide(host, HOVER_RECHECK_MS);
        return;
      }
      hide(host);
    }, delay);
  };

  const reveal = (host: Element) => {
    const t = ensureThumb(host);
    layout(host, t);
    t.node.classList.add("show");
    scheduleHide(host, HIDE_DELAY_MS);
  };

  document.addEventListener(
    "scroll",
    (e) => {
      // 根滚动时 target 是 document,落到 <html>(scrollingElement)。
      const el =
        e.target instanceof Element ? e.target : document.scrollingElement;
      if (el && isScrollHost(el)) reveal(el);
    },
    { capture: true, passive: true },
  );

  document.addEventListener(
    "pointerover",
    (e) => {
      // 沿祖先链把指针所在的滚动宿主点亮(通常只有 .content 或 textarea)。
      for (
        let el = e.target instanceof Element ? e.target : null;
        el;
        el = el.parentElement
      ) {
        if (isScrollHost(el)) reveal(el);
      }
    },
    { capture: true, passive: true },
  );

  // 窗口尺寸变化时,可见拇指的几何会失真;简单起见直接淡出,下次滚动/悬停
  // 重新按新几何出现。
  window.addEventListener("resize", () => {
    document.querySelectorAll<HTMLDivElement>(".sb-thumb.show").forEach((n) => {
      n.classList.remove("show");
    });
  });

  // 孤儿拇指兜底(单例 observer,整个窗口生命周期只建一个,不随拇指增删
  // 反复创建/销毁):document.body 子树任意结构变化都触发一次全量核对,
  // 已断开的宿主立刻摘除其拇指,不依赖"恰好有淡出定时器在跑"。
  const sweepDisconnectedHosts = () => {
    for (const [host, t] of thumbs) {
      if (!host.isConnected) removeThumb(host, t);
    }
  };
  new MutationObserver(sweepDisconnectedHosts).observe(document.body, {
    childList: true,
    subtree: true,
  });
}
