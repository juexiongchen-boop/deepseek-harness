/* elementFromPoint 找出白色覆盖层真凶 */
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
  await page.waitForTimeout(1200);

  const probe = await page.evaluate(() => {
    function chainAt(x, y) {
      const out = [];
      let el = document.elementFromPoint(x, y);
      while (el && out.length < 10) {
        const cs = getComputedStyle(el);
        out.push({
          tag: el.tagName,
          cls: String(el.className && el.className.slice ? el.className : '').slice(0, 60),
          phase: el.getAttribute && el.getAttribute('data-phase'),
          bg: cs.backgroundColor,
          bgImg: cs.backgroundImage.slice(0, 50),
          z: cs.zIndex, pos: cs.position, op: cs.opacity,
        });
        el = el.parentElement;
      }
      return out;
    }
    return { at800x300: chainAt(800, 300), at800x700: chainAt(800, 700) };
  });
  console.log(JSON.stringify(probe, null, 2));
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
