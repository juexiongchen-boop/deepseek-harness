// 带控制台捕获的深空流光验证：设置皮肤 → 校验 attr/CSS/层 → 截图
const { chromium } = require('playwright-core');
(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: true,
    args: ['--disable-gpu', '--enable-unsafe-swiftshader', '--force-color-profile=srgb'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const logs = [];
  page.on('console', m => logs.push(m.type() + ': ' + m.text().slice(0, 200)));
  page.on('pageerror', e => logs.push('PAGEERROR: ' + String(e).slice(0, 300)));
  await page.goto('http://127.0.0.1:3080/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  await page.evaluate(() => document.body.setAttribute('data-ds-skin', 'flow-deep'));
  await page.waitForTimeout(2500);
  const state = await page.evaluate(() => ({
    attr: document.body.getAttribute('data-ds-skin'),
    flowCss: !!document.querySelector('style[data-plugin="dsh-flow-skin"]'),
    layoutCss: !!document.querySelector('style[data-plugin="dsh-skin-layout"]'),
    ball: !!document.querySelector('.dsh-flow-ball'),
    stars: !!document.querySelector('.dsh-flow-stars'),
    registry: typeof window.__dshSkinLayout,
  }));
  console.log('STATE', JSON.stringify(state));
  await page.screenshot({ path: 'live-flowdeep4.png' });
  console.log('LOGS:', logs.filter(l => /error|ERROR|flow|skin/i.test(l)).slice(0, 15).join('\n') || '(none)');
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
