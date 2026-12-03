// Open the disposable workspace populated by the HarmonyOS interoperability test.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { launchDesktop, closeDesktop } from './desktop-session.mjs';

const root = resolve(import.meta.dirname, '../..');
const [data, text] = process.argv.slice(2);
assert(data && text);
const { application, displayServer } = await launchDesktop(root, data);
try {
  const page = await application.firstWindow();
  await page.waitForFunction(() => document.querySelector('#wClass') || document.querySelector('#app .nav [data-act="cm-records"]'));
  if (await page.locator('#wClass').isVisible()) {
    await page.locator('#wClass').fill('互通测试班');
    await page.locator('[data-act="w-go"]').click();
  }
  await page.locator('#app .nav [data-act="cm-records"]').click();
  await page.getByRole('heading', { name: '课堂记录', exact: true }).waitFor();
  await page.getByRole('button', { name: '打开记录：' + text, exact: true }).click();
  const body = page.getByRole('textbox', { name: '记录内容', exact: true });
  assert.equal(await body.inputValue(), text);
} finally {
  await closeDesktop(application, displayServer);
}
