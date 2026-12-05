/* 点 WorkingFile 下拉找会话列表 → 打开最近会话 → 激活皮肤截图 */
const path = require('path');
const { chromium } = require(path.join(process.env.USERPROFILE, '.dsh/skills/inspiration-library/scripts/node_modules/playwright-core'));

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('http://127.0.0.1:3080', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(6000);

  // 点工作区选择器（WorkingFile ⌄）
  const c1 = await page.evaluate(() => {
    const els = [...document.querySelectorAll('button, [role="button"]')];
    const b = els.find(el => /WorkingFile/.test(el.textContent || '') && (el.textContent || '').length < 30);
    if (b) { b.click(); return true; } return false;
  });
  console.log('open ws dropdown:', c1);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'F:\\DeepseekHarness\\WorkingFile\\dsh-flow-skin\\dropdown.png' });

  // 看下拉里有什么
  const items = await page.evaluate(() => {
    return [...document.querySelectorAll('[role="menu"] *, [role="listbox"] *, [class*="popover"] *, [class*="dropdown"] *')]
      .filter(el => el.children.length === 0 && (el.textContent || '').trim().length > 1)
      .map(el => (el.textContent || '').trim().slice(0, 30)).slice(0, 20);
  });
  console.log('dropdown items:', JSON.stringify(items));
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
