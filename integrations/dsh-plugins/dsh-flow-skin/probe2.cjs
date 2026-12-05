/* 定位：--dsw-* token 到底写在哪（内联 vs 样式表），谁会赢 */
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
    const out = {};
    out.htmlInline = (document.documentElement.getAttribute('style') || '').slice(0, 200);
    out.bodyInline = (document.body.getAttribute('style') || '').slice(0, 200);
    // 找所有内联写了 --dsw-alias-bg-base 的元素
    out.inlineTokenHolders = [];
    document.querySelectorAll('[style]').forEach(el => {
      const s = el.getAttribute('style');
      if (s.includes('--dsw-alias-bg-base')) {
        out.inlineTokenHolders.push(el.tagName + '.' + (el.className && el.className.slice ? el.className.slice(0, 40) : '') + ' :: ' + s.match(/--dsw-alias-bg-base:\s*[^;]+/)[0]);
      }
    });
    out.inlineTokenHolders = out.inlineTokenHolders.slice(0, 5);
    // 实际生效值
    out.computedBgBase = getComputedStyle(document.body).getPropertyValue('--dsw-alias-bg-base');
    // 主区白色到底是谁画的：hero 根及其祖先链的 computed background
    const hero = document.querySelector("[data-phase='hero']");
    out.chain = [];
    let el = hero;
    while (el && out.chain.length < 8) {
      const cs = getComputedStyle(el);
      out.chain.push({
        tag: el.tagName, cls: (el.className && el.className.slice ? String(el.className).slice(0, 50) : ''),
        bg: cs.backgroundColor, bgImg: cs.backgroundImage.slice(0, 60),
        size: Math.round(el.getBoundingClientRect().width) + 'x' + Math.round(el.getBoundingClientRect().height),
      });
      el = el.parentElement;
    }
    return out;
  });
  console.log(JSON.stringify(probe, null, 2));
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
