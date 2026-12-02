// Expo generates the extension target and entitlements. Our controller stores originals
// in the App Group and completes the share without forcing the host app to launch.
const fs = require("node:fs/promises");
const path = require("node:path");
const { withFinalizedMod } = require("expo/config-plugins");
module.exports = config => withFinalizedMod(config, ["ios", async mod => {
  const target = path.join(mod.modRequest.platformProjectRoot, "expo-sharing-extension");
  await fs.copyFile(path.join(__dirname, "PhotoShareViewController.swift"), path.join(target, "ShareIntoViewController.swift"));
  const plist = path.join(target, "Info.plist");
  await fs.writeFile(plist, (await fs.readFile(plist, "utf8")).replace(/(<key>CFBundleDisplayName<\/key>\s*<string>)[^<]*/, "$1ClassMemo"));
  return mod;
}]);
