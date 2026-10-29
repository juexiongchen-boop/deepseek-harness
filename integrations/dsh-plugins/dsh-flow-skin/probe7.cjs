/* 枚举 hero 根子树 + 全页 backdrop-filter/canvas 持有者 */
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
  await page.waitForTimeout(1500);

  const probe = await page.evaluate(() => {
    const hero = document.querySelector("[data-phase='hero']");
    const tree = [];
    if (hero) {
      hero.querySelectorAll('*').forEach(el => {
        const r = el.getBoundingClientRect();
        if (r.width < 200 || r.height < 150) return;
        const cs = getComputedStyle(el);
        tree.push({
          tag: el.tagName, cls: String(el.className && el.className.slice ? el.className : '').slice(0, 55),
          bg: cs.backgroundColor.slice(0, 30), img: cs.backgroundImage.slice(0, 45),
          bf: cs.backdropFilter.slice(0, 30), f: cs.filter.slice(0, 30),
          rect: Math.round(r.x) + ',' + Math.round(r.y) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height),
        });
      });
    }
    const backdrops = [];
    document.querySelectorAll('*').forEach(el => {
      const cs = getComputedStyle(el);
      if (cs.backdropFilter !== 'none' || (cs.filter !== 'none' && cs.filter !== '')) {
        const r = el.getBoundingClientRect();
        backdrops.push({ tag: el.tagName, cls: String(el.className && el.className.slice ? el.className : '').slice(0, 55), bf: cs.backdropFilter.slice(0, 40), f: cs.filter.slice(0, 40), bg: cs.backgroundColor.slice(0, 30), rect: Math.round(r.width) + 'x' + Math.round(r.height) });
      }
    });
    const canvases = [];
    document.querySelectorAll('canvas').forEach(c => {
      const r = c.getBoundingClientRect();
      canvases.push({ cls: String(c.className || '').slice(0, 40), rect: Math.round(r.x) + ',' + Math.round(r.y) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) });
    });
    return { tree: tree.slice(0, 25), backdrops: backdrops.slice(0, 20), canvases };
  });
  console.log(JSON.stringify(probe, null, 2));
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
