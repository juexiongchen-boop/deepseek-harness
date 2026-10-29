// active 态复验 + 切肤回滚验证
const { chromium } = require('playwright-core');
(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: true,
    args: ['--disable-gpu', '--enable-unsafe-swiftshader', '--force-color-profile=srgb'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const logs = [];
  page.on('pageerror', e => logs.push('PAGEERROR: ' + String(e).slice(0, 300)));
  await page.goto('http://127.0.0.1:3080/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  await page.evaluate(() => document.body.setAttribute('data-ds-skin', 'flow-deep'));
  await page.click('.xoPAlG_projectRow');
  await page.waitForTimeout(1000);
  await page.click('.xoPAlG_sessionRow');
  await page.waitForTimeout(3500);
  const arc = await page.evaluate(() => [...document.querySelectorAll('.dsh-flow-arcnode')].map(n => n.textContent));
  console.log('ARC_NODES', JSON.stringify(arc));
  await page.screenshot({ path: 'v2-active2.png', timeout: 60000 });

  // 切走皮肤：回滚验证
  await page.evaluate(() => document.body.removeAttribute('data-ds-skin'));
  await page.waitForTimeout(2000);
  const rollback = await page.evaluate(() => ({
    layers: document.querySelectorAll('.dsh-flow-bg').length,
    arcs: document.querySelectorAll('.dsh-flow-arcnav').length,
    ball: document.querySelectorAll('.dsh-flow-ball').length,
    // 布局包调度：skin attr 没了 → useActivePack null → 应回落官方渲染
    flowCards: document.querySelectorAll('.flow-assistant-card').length,
    fallbackBubbles: document.querySelectorAll('.dsl-user-bubble, [data-chat-flow-kind]').length,
  }));
  console.log('ROLLBACK', JSON.stringify(rollback));
  await page.screenshot({ path: 'v2-rollback.png', timeout: 60000 });
  console.log('ERRS:', logs.join('\n') || '(none)');
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
