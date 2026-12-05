/* 验证 body[data-ds-skin] 是否被 presenter 回写覆盖 */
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
  await page.evaluate(() => document.body.setAttribute('data-ds-skin', 'flow-deep'));
  const timeline = await page.evaluate(async () => {
    const rec = [];
    const t0 = Date.now();
    while (Date.now() - t0 < 4000) {
      rec.push((Date.now() - t0) + 'ms:' + document.body.getAttribute('data-ds-skin'));
      await new Promise(r => setTimeout(r, 500));
    }
    return rec;
  });
  const final = await page.evaluate(() => ({
    attr: document.body.getAttribute('data-ds-skin'),
    heroBg: getComputedStyle(document.querySelector("[data-phase='hero']")).backgroundColor,
    layers: document.querySelectorAll('.dsh-flow-bg').length,
  }));
  console.log('TIMELINE:', timeline.join(' | '));
  console.log('FINAL:', JSON.stringify(final));
  await page.screenshot({ path: 'F:\\DeepseekHarness\\WorkingFile\\dsh-flow-skin\\live-flowdeep3.png' });
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
