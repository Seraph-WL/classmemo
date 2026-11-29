/**
 * 密钥预填的竞态守卫,抽成
 * 纯函数以便 vitest 覆盖(此前 `AsrTab.tsx`/`LlmTab.tsx` 里这段判断完全没有
 * 单测)。
 *
 * 背景——`prefillSecrets`/`prefillKey` 都要经 `getDoubaoKeyStatus`/
 * `getLlmKeyStatus` + `revealSecret` 两段异步 IPC 才能把真实密钥值取回来,
 * 从"发起预填"到"结果落地"之间存在时间窗口。如果用户恰好在这段窗口期已经
 * 开始在输入框里打字(dirty 从 false 变成 true),预填结果落地时如果无条件
 * 覆盖:
 * 1. 会静默丢弃用户刚输入的内容(用户毫无感知);
 * 2. 更糟的是,原代码在套用预填值的同时会把 dirty 强制清回 false——用户
 *    之后如果不再动这个输入框直接点保存,会因为 dirty=false 而完全不写入
 *    config.json(0600),相当于用户的修改凭空消失且没有任何报错。
 *
 * 守卫规则很简单:只有"从发起预填到结果落地这段时间里,用户始终没有弄脏
 * 这个字段"才套用取回的值;否则跳过,原样保留用户当前输入和 dirty 状态。
 *
 * 用法要点:`dirtyAtResolution` 必须是"结果落地那一刻"的实时值——在 React
 * 里意味着调用方要用 `useRef` 镜像 dirty 状态(而不是直接读发起预填时刻闭包
 * 捕获的 state,那样永远是 false,起不到守卫作用),在 `revealSecret` 的
 * await 之后、真正调用 `setXxx(revealed)` 之前读取 ref 的当前值传进来。
 *
 * 多目标场景(如 `LlmTab` 按服务商切换,`revealSecret` 可能后到的结果已经
 * 属于不再显示的旧服务商)另需核对"结果落地时选中的还是不是发起时的那个
 * 目标",这一层由调用方按自己的目标模型另行核对(`LlmTab` 已有的
 * `providerRef.current === id` 检查),不合并进这个函数——这里只承担 dirty
 * 这一个维度的判断,好让 `AsrTab`(双字段、无多目标概念)和 `LlmTab`
 * (单字段、有多目标概念)都能直接复用同一个判断,不用各写一份。
 */
export function shouldApplyPrefilledSecret(dirtyAtResolution: boolean): boolean {
  return !dirtyAtResolution;
}

/**
 * 设置自动保存的核心判定,抽成纯函数以便 vitest 覆盖:
 * 密钥字段在失焦 / 离开 tab / 关窗兜底时,是否应把当前值写回 config.json。
 *
 * ★铁律(最重要的正确性属性)——只有"用户本次真正改动过(dirty=true)
 * 且当前值非空"才写:
 * 1. `dirty=false` 一律跳过:小眼睛掩码 ●●● 的占位(以及预填回来的真实值)
 *    都以 dirty=false 落地,绝不能被自动保存无意义地写回、更不能覆盖真实
 *    密钥——这正是 `shouldApplyPrefilledSecret` 竞态守卫的另一端(一个管
 *    "取回时要不要回填",一个管"自动保存时要不要写回",共用同一个 dirty
 *    维度)。
 * 2. dirty 但清空(全空白)也跳过:沿用一贯的"清空 = 保持已存密钥不变"
 *    语义,不做"清空即删除"。
 *
 * 三处调用点复用同一判断:`AsrTab` 的豆包 token / api_key,`LlmTab` 的
 * 各服务商 api_key——不各写一份 `dirty && value.trim() !== ""` 以免漂移。
 */
export function shouldPersistSecretOnAutoSave(dirty: boolean, value: string): boolean {
  return dirty && value.trim() !== "";
}
