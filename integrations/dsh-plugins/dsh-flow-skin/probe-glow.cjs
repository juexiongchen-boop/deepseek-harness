// 探测伪元素/全局背景里的粉色辉光
const { chromium } = require('playwright-core');
(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: true,
    args: ['--disable-gpu', '--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('http://127.0.0.1:3080/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  await page.evaluate(() => document.body.setAttribute('data-ds-skin', 'flow-deep'));
  await page.waitForTimeout(1200);
  const info = await page.evaluate(() => {
    const pe = (sel, pseudo) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const cs = getComputedStyle(el, pseudo);
      return { content: cs.content, bg: cs.background.slice(0, 220), filter: cs.filter.slice(0, 80), inset: cs.inset, w: cs.width, h: cs.height };
    };
    return {
      bodyBg: getComputedStyle(document.body).background.slice(0, 300),
      rootBg: getComputedStyle(document.querySelector('[data-slot="root"]')).background.slice(0, 300),
      logoBefore: pe('.AmGqDq_logoRow', '::before'),
      logoAfter: pe('.AmGqDq_logoRow', '::after'),
      clockBefore: pe('.AmGqDq_clock', '::before'),
      clockTimeCs: (() => { const el = document.querySelector('.AmGqDq_clockTime'); const cs = getComputedStyle(el); return { fill: cs.webkitTextFillColor, bgClip: cs.webkitBackgroundClip, bg: cs.background.slice(0, 200), textShadow: cs.textShadow }; })(),
      sidebarBefore: pe('.AmGqDq_root', '::before'),
      sidebarColBefore: pe('._8ApusW_sidebarCol', '::before'),
      frameBefore: pe('._8ApusW_frame', '::before'),
      // 所有 fixed/absolute 且在左上区域的大尺寸元素
      absEls: [...document.querySelectorAll('body *')].filter(n => {
        const cs = getComputedStyle(n);
        if (cs.position !== 'fixed' && cs.position !== 'absolute') return false;
        const b = n.getBoundingClientRect();
        return b.x < 300 && b.y < 120 && b.width > 100 && b.height > 60;
      }).map(n => ({ cls: String(n.className).slice(0, 70), bg: getComputedStyle(n).background.slice(0, 160) })).slice(0, 10),
    };
  });
  console.log(JSON.stringify(info, null, 1));
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
