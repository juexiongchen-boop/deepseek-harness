// 定位：hero 标题/输入框矩形 + 侧栏顶部粉色辉光来源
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
    const r = (sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)].join(','); };
    // 找 hero 标题
    let headline = null;
    document.querySelectorAll('.Hs9FYq_root h1, .Hs9FYq_root [class*="headline"], .Hs9FYq_root [class*="title"]').forEach(el => {
      const t = (el.textContent || '').trim();
      if (t && t.length < 20 && !headline) headline = { sel: el.className, text: t, rect: r2(el) };
    });
    function r2(el) { const b = el.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)].join(','); }
    // 侧栏顶部所有元素的背景，找粉色辉光
    const sidebar = document.querySelector('.AmGqDq_root');
    const chain = [];
    let el = document.querySelector('.AmGqDq_logoRow');
    while (el) {
      const cs = getComputedStyle(el);
      chain.push({ cls: el.className, bg: cs.background.slice(0, 200), glow: cs.boxShadow.slice(0, 100) });
      el = el.parentElement;
    }
    // logoRow 内部子元素
    const logoKids = [...(document.querySelector('.AmGqDq_logoRow') || { children: [] }).children].map(k => ({
      cls: k.className, rect: r2(k), bg: getComputedStyle(k).background.slice(0, 160),
    }));
    // 找侧栏区域内带渐变/发光的元素
    const glowSuspects = [];
    sidebar.querySelectorAll('*').forEach(n => {
      const cs = getComputedStyle(n);
      const b = n.getBoundingClientRect();
      if (b.y < 100 && (cs.background.includes('gradient') || cs.boxShadow !== 'none' || cs.filter !== 'none')) {
        glowSuspects.push({ cls: String(n.className).slice(0, 60), rect: r2(n), bg: cs.background.slice(0, 140), shadow: cs.boxShadow.slice(0, 80), filter: cs.filter });
      }
    });
    return {
      headline,
      workspaceRow: r('.Hs9FYq_heroWorkspaceRow'),
      composerCard: r('[data-composer-card]'),
      composerSeat: r('[data-composer-seat]'),
      scrollBody: r('.Hs9FYq_scrollBody'),
      logoChain: chain,
      logoKids,
      glowSuspects: glowSuspects.slice(0, 8),
    };
  });
  console.log(JSON.stringify(info, null, 1));
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
