// 验证 ①层 v2：hero 态截图 + 关键元素探测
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
  await page.waitForTimeout(2500);
  const state = await page.evaluate(() => {
    const r = (sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)].join(','); };
    return {
      ballZone: r('.dsh-flow-ballZone'),
      wave: r('.dsh-flow-wave'),
      halo: r('.dsh-flow-haloRing'),
      clockTime: r('.AmGqDq_clockTime'),
      haloOpacity: (document.querySelector('.dsh-flow-haloRing') || {}).style ? getComputedStyle(document.querySelector('.dsh-flow-haloRing')).opacity : null,
      starsS1: !!document.querySelector('.dsh-flow-stars.s1'),
    };
  });
  console.log('STATE', JSON.stringify(state));
  await page.screenshot({ path: 'v2-hero.png', timeout: 90000 });
  console.log('LOGS:', logs.filter(l => /error|ERROR|flow|skin/i.test(l)).slice(0, 12).join('\n') || '(none)');
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
