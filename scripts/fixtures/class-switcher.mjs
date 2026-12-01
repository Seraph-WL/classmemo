export async function switchClass(page, cid) {
  await page.getByRole('button', {name:/^切换班级/}).click();
  const picker = page.getByRole('dialog', {name:'切换班级', exact:true});
  const option = cid
    ? picker.locator('[data-act="cls-switch"][data-cid="' + cid + '"]')
    : picker.locator('[data-act="cls-switch"]:not([aria-current="true"])').first();
  await option.click();
  await picker.waitFor({state:'hidden'});
}
