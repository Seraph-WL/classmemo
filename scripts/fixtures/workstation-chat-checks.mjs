import assert from 'node:assert/strict';

export async function verifyWorkstationChat(page) {
  const studentId = await page.evaluate(() => {
    const student = window.allStudents()[0];
    window.S.chats.unshift({
      id:'example-review',title:'课堂观察评语',date:Date.now(),sid:student.id,saveAs:'comment',
      msgs:[{role:'user',content:'请帮我写评语'},{role:'assistant',content:'能主动表达自己的解题思路。'}]
    });
    // Keep the local test request open until the user presses Stop.
    window.AIC.stream = (_messages,_write,signal) => new Promise((_resolve,reject) => {
      signal.addEventListener('abort', () => reject(Object.assign(new Error('已停止生成'),{abort:true})), {once:true});
    });
    return student.id;
  });
  await page.locator('#app .nav [data-act=go][data-page=ai]').click();
  const prior = page.locator('#main [data-act="open-chat"][data-id="example-review"]');
  await prior.click();
  const save = page.locator('[data-act="msg-save-cmt"]');
  await save.click();
  assert.equal(await save.isDisabled(),true);
  await page.locator('[data-act="ai-home"]').click(); await prior.click();
  assert.equal(await save.isDisabled(),true);
  assert.equal(await page.evaluate(sid => window.stuById(sid).comments.filter(c => c.text === '能主动表达自己的解题思路。').length,studentId),1);
  await page.locator('[data-act=chat-regen]').click();
  const stop = page.locator('[data-act="ai-stop"]');
  await stop.click();
  const retry = page.locator('[data-act="chat-retry"]');
  await retry.waitFor();
  assert.equal(await page.evaluate(() => window.AIP.busy),false);
  await retry.click(); await stop.click(); await retry.waitFor();
  await page.locator('[data-act=chat-copy-prompt]').click();
  await page.locator('#modalHost .modal').waitFor(); await page.keyboard.press('Escape');
  await page.locator('[data-act=chat-del]').click();
  await page.locator('#modalHost [data-act=confirm-ok]').click();
  assert.equal(await page.evaluate(() => window.S.chats.some(c => c.id==='example-review')),false);
}
