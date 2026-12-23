import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

// Open only the saved file, in an offline browser session with no desktop preload.
export async function checkOfflineHtml(application, path, check) {
  // The Electron session blocks requests. Playwright also drives navigator.onLine.
  await application.context().setOffline(true);
  const opened = application.waitForEvent('window');
  const host = await application.evaluateHandle(({ BrowserWindow }) => new BrowserWindow({
    width: 900, height: 720, show: false,
    webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true, partition: 'offline-html' },
  }));
  try {
    await host.evaluate(async (window, file) => {
      window.webContents.session.enableNetworkEmulation({ offline: true });
      await window.loadFile(file);
      window.show();
    }, path);
    const page = await opened;
    page.setDefaultTimeout(12000);
    assert.equal(page.url(), pathToFileURL(path).href);
    assert.deepEqual(await page.evaluate(() => [navigator.onLine, typeof window.classmemo, typeof window.require]),
      [false, 'undefined', 'undefined']);
    await check(page);
  } finally {
    await host.evaluate(window => window.destroy());
    await host.dispose();
    await application.context().setOffline(false);
  }
}
