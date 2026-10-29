// 探测侧栏顶部时钟被裁切/辉光糊掉的根因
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
  await page.waitForTimeout(1500);
  const info = await page.evaluate(() => {
    const pick = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)].join(','),
        bg: cs.background.slice(0, 160),
        filter: cs.filter, backdrop: cs.backdropFilter,
        overflow: cs.overflow, shadow: cs.boxShadow.slice(0, 120),
      };
    };
    return {
      sidebarCol: pick('._8ApusW_sidebarCol'),
      sidebar: pick('[data-slot="sidebar"]'),
      sideRoot: pick('.AmGqDq_root'),
      logoRow: pick('.AmGqDq_logoRow'),
      clock: pick('.AmGqDq_clock'),
      clockTime: pick('.AmGqDq_clockTime'),
      workbenchCard: pick('.dsh-taskboard-card'),
      todoBox: pick('.R2qilq_box'),
      meterCard: pick('._pC5TG_card'),
      overlayLayer: pick('._8ApusW_overlayLayer'),
      composerBar: pick('.bemSsW_root'),
      composerCard: pick('[data-composer-card]'),
      heroVideo: pick('.hElHUG_layer'),
    };
  });
  console.log(JSON.stringify(info, null, 1));
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
