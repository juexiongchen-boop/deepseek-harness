/* 全文档扫描：找出所有「大尺寸浅色背景」元素 + hero 链伪元素 */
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
    const light = [];
    document.querySelectorAll('*').forEach(el => {
      const r = el.getBoundingClientRect();
      if (r.width < 400 || r.height < 300) return;
      const cs = getComputedStyle(el);
      const m = cs.backgroundColor.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      const lightBg = m && (+m[1] > 200 && +m[2] > 200 && +m[3] > 200) && (m[4] === undefined || +m[4] > 0.5);
      const lightImg = /rgba?\((2\d\d|25[0-5])/.test(cs.backgroundImage);
      if (lightBg || lightImg) {
        light.push({
          tag: el.tagName, cls: String(el.className && el.className.slice ? el.className : '').slice(0, 60),
          bg: cs.backgroundColor, img: cs.backgroundImage.slice(0, 70),
          rect: Math.round(r.x) + ',' + Math.round(r.y) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height),
          pseudo: null,
        });
      }
    });
    // hero 链伪元素
    const hero = document.querySelector("[data-phase='hero']");
    const scroll = hero && hero.querySelector('.Hs9FYq_scrollBody') || hero && hero.firstElementChild;
    const pseudos = [];
    [hero, scroll].forEach(el => {
      if (!el) return;
      ['::before', '::after'].forEach(p => {
        const cs = getComputedStyle(el, p);
        pseudos.push({
          on: (String(el.className).slice(0, 30) || el.tagName) + p,
          bg: cs.backgroundColor, img: cs.backgroundImage.slice(0, 70),
          content: cs.content, display: cs.display, inset: cs.inset, filter: cs.filter.slice(0, 40), backdrop: cs.backdropFilter.slice(0, 40),
        });
      });
    });
    return { light, pseudos };
  });
  console.log(JSON.stringify(probe, null, 2));
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
