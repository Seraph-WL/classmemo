/** Links come only from the build's distribution configuration. */
export function mobileStoreUrl(platform: string, raw: unknown, appId: string | null) {
  if (typeof raw !== "string") return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return undefined;
    if (platform === "ios" && url.hostname === "apps.apple.com" && /\/app\/(?:[^/]+\/)?id\d+\/?$/.test(url.pathname)) return url.href;
    if (platform !== "android" || !appId) return undefined;
    if (url.hostname === "sj.qq.com" && url.pathname === "/appdetail/" + appId) return url.href;
    if (url.searchParams.get("id") !== appId) return undefined;
    if ((url.hostname === "play.google.com" && url.pathname === "/store/apps/details") ||
        (url.hostname === "app.mi.com" && url.pathname === "/details")) return url.href;
  } catch { /* Ignore invalid release metadata. */ }
  return undefined;
}
