import assert from "node:assert/strict";
import test from "node:test";
import { mobileStoreUrl } from "./mobile-release";

test("only the correct distribution page can be offered for an installed mobile build", () => {
  const android = "site.classmemo.mobile";
  for (const url of [
    "https://play.google.com/store/apps/details?id=" + android,
    "https://app.mi.com/details?id=" + android,
    "https://sj.qq.com/appdetail/" + android,
  ]) {
    assert.equal(mobileStoreUrl("android", url, android), url);
    assert.equal(mobileStoreUrl("ios", url, android), undefined);
    assert.equal(mobileStoreUrl("android", url, "org.other"), undefined);
  }
  const ios = "https://apps.apple.com/cn/app/classmemo/id100000";
  assert.equal(mobileStoreUrl("ios", ios, android), ios);
  for (const bad of [undefined, "https://apps.apple.com.evil.test/app/id1", ios.replace("https:", "http:"), "https://apps.apple.com/"]) {
    assert.equal(mobileStoreUrl("ios", bad, android), undefined);
  }
});
