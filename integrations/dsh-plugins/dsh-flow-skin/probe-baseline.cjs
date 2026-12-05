// 基线：当前线上皮肤在 hero / 会话态的实际渲染（重新设计前留档）
const { chromium } = require('playwright-core');
(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: true,
    args: ['--disable-gpu', '--enable-unsafe-swiftshader', '--force-color-profile=srgb'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const logs = [];
  page.on('console', m => logs.push(m.type() + ': ' + m.text().slice(0, 160)));
  page.on('pageerror', e => logs.push('PAGEERROR: ' + String(e).slice(0, 300)));
  await page.goto('http://127.0.0.1:3080/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  await page.evaluate(() => document.body.setAttribute('data-ds-skin', 'flow-deep'));
  await page.waitForTimeout(3000);
  const state = await page.evaluate(() => ({
    skin: document.body.getAttribute('data-ds-skin'),
    phase: (document.querySelector('[data-phase]') || {}).dataset ? document.querySelector('[data-phase]').getAttribute('data-phase') : null,
    ball: !!document.querySelector('.dsh-flow-ball'),
    stars: !!document.querySelector('.dsh-flow-stars'),
    registry: typeof window.__dshSkinLayout,
    composer: !!document.querySelector('[data-composer-card]'),
  }));
  console.log('STATE', JSON.stringify(state));
  await page.screenshot({ path: 'baseline-hero.png' });
  console.log('LOGS:', logs.filter(l => /error|ERROR|flow|skin/i.test(l)).slice(0, 12).join('\n') || '(none)');
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
