/**
 * 设置页「帮助与反馈」——纯函数,不依赖任何
 * Tauri API,便于 vitest 直接测试字符串拼接/编码是否正确。真实的 IO(取
 * 版本号/操作系统/打包日志)由 `GeneralTab.tsx` 用 `ipc.ts` 的 `cmd` 取到
 * 值之后传进来。
 *
 * 反馈落点是一个飞书多维表格「表单」分享链接(下方 FEEDBACK_FORM_URL);
 * URL 预填格式依据飞书官方帮助中心《设置多维表格表单预填默认值》。
 */

/** 表单分享链接(零凭据、结构化、支持附件——反馈入口)。 */
export const FEEDBACK_FORM_URL =
  "https://my.feishu.cn/share/base/form/shrcnt7VlikkVArEBXEKuKWlnYW";

/** 需要 URL 预填的三个表单文本题目,以及本函数入参对应的 key。 */
export type FeedbackPrefillFields = {
  /** 表单题目「应用版本」。 */
  version: string;
  /** 表单题目「操作系统」。 */
  os: string;
  /** 表单题目「当前引擎」。 */
  engine: string;
};

/**
 * 拼接表单分享链接的 URL 预填参数。
 *
 * 飞书官方文档《设置多维表格表单预填默认值》
 * (https://www.feishu.cn/hc/zh-CN/articles/763023425825)约定的格式:
 * 在表单分享链接后拼接 `?prefill_<字段名>=<值>`,字段名必须与表单题目
 * 标题完全一致(本表单三个文本题目:应用版本/操作系统/当前引擎),多个
 * 字段用 `&` 连接。
 *
 * 字段名本身是中文,和值一样必须做 URL 编码——不能因为它"看起来是参数
 * 名而不是参数值"就手写省略编码,`encodeURIComponent` 对两者一视同仁地
 * 编码。
 */
export function buildFeedbackFormUrl(fields: FeedbackPrefillFields): string {
  const pairs: [string, string][] = [
    ["应用版本", fields.version],
    ["操作系统", fields.os],
    ["当前引擎", fields.engine],
  ];
  const query = pairs
    .map(([name, value]) => `prefill_${encodeURIComponent(name)}=${encodeURIComponent(value)}`)
    .join("&");
  return `${FEEDBACK_FORM_URL}?${query}`;
}
