/* 激活皮肤态截图（--disable-gpu 走 SwiftShader，与冒烟/演示同条件） */
const path = require('path');
const { chromium } = require(path.join(process.env.USERPROFILE, '.dsh/skills/inspiration-library/scripts/node_modules/playwright-core'));

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: true,
    args: ['--disable-gpu'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('http://127.0.0.1:3080', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(6000);
  await page.evaluate(() => document.body.setAttribute('data-ds-skin', 'flow-deep'));
  await page.waitForTimeout(8000);
  await page.screenshot({ path: 'F:\\DeepseekHarness\\WorkingFile\\dsh-flow-skin\\live-flowdeep2.png' });
  await browser.close();
  console.log('done');
})().catch(e => { console.error('FATAL', e); process.exit(1); });
