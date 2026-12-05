/* 球发黑定位：捕获 shader 编译日志 + 等待 10s 让 rAF 推进 + 截球区 */
const path = require('path');
const { chromium } = require(path.join(process.env.USERPROFILE, '.dsh/skills/inspiration-library/scripts/node_modules/playwright-core'));

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const logs = [];
  page.on('console', m => { const t = m.text(); if (/dsh-flow|shader|webgl/i.test(t)) logs.push(m.type() + ': ' + t.slice(0, 300)); });
  await page.goto('http://127.0.0.1:3080', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(6000);
  await page.evaluate(() => document.body.setAttribute('data-ds-skin', 'flow-deep'));
  await page.waitForTimeout(10000);   // 让动画推进
  const info = await page.evaluate(() => {
    const c = document.querySelector('.dsh-flow-ball');
    if (!c) return { ball: false };
    return { ball: true, w: c.width, h: c.height, cw: c.clientWidth, ch: c.clientHeight };
  });
  console.log('LOGS:', JSON.stringify(logs.slice(0, 6)));
  console.log('INFO:', JSON.stringify(info));
  await page.screenshot({ path: 'F:\\DeepseekHarness\\WorkingFile\\dsh-flow-skin\\ball-clip.png', clip: { x: 640, y: 60, width: 440, height: 440 } });
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
