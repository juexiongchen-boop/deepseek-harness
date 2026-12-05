/* dsh-flow-skin 真实 GUI 诊断：激活 flow-deep 皮肤态 → 截图 + 断言装饰层/样式/控制台错误 */
const path = require('path');
const { chromium } = require(path.join(process.env.USERPROFILE, '.dsh/skills/inspiration-library/scripts/node_modules/playwright-core'));

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: true,
    args: ['--window-size=1440,900'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const consoleErrs = [];
  page.on('console', m => { if (m.type() === 'error') consoleErrs.push(m.text().slice(0, 200)); });
  page.on('pageerror', e => consoleErrs.push('PAGEERROR: ' + String(e).slice(0, 200)));

  await page.goto('http://127.0.0.1:3080', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(6000);                       // 等 SPA 起来 + 皮肤插件注册

  // 模拟皮肤激活（等同 presenter 写的 body 属性）
  await page.evaluate(() => document.body.setAttribute('data-ds-skin', 'flow-deep'));
  await page.waitForTimeout(2000);                       // 等 600ms 同步循环注入层

  const probe = await page.evaluate(() => {
    const q = s => document.querySelector(s);
    const cs = el => el ? getComputedStyle(el) : null;
    const hero = q("[data-phase='hero']") || q('[data-phase]');
    const composer = q('[data-composer-card]');
    return {
      skinAttr: document.body.getAttribute('data-ds-skin'),
      styleTag: !!q("style[data-plugin-css='dsh-flow-skin/css']"),
      fontLinks: document.querySelectorAll("link[data-plugin='dsh-flow-skin']").length,
      layers: document.querySelectorAll('.dsh-flow-bg').length,
      balls: document.querySelectorAll('.dsh-flow-ball').length,
      stars: document.querySelectorAll('.dsh-flow-stars').length,
      cursor: !!q('#dsh-flow-cursor'),
      phases: [...document.querySelectorAll('[data-phase]')].map(e => e.tagName + ':' + e.getAttribute('data-phase')),
      heroBg: hero ? cs(hero).backgroundImage.slice(0, 80) : null,
      heroPos: hero ? cs(hero).position : null,
      composerBg: composer ? cs(composer).backgroundImage.slice(0, 90) : null,
      composerBorder: composer ? cs(composer).border : null,
      bodyFont: cs(document.body).fontFamily.slice(0, 60),
      misansLoaded: document.fonts ? [...document.fonts].some(f => f.family.includes('MiSans') && f.status === 'loaded') : null,
    };
  });
  console.log(JSON.stringify(probe, null, 2));
  console.log('CONSOLE_ERRORS:', JSON.stringify(consoleErrs.slice(0, 8)));

  await page.screenshot({ path: 'F:\\DeepseekHarness\\WorkingFile\\dsh-flow-skin\\live-flowdeep.png' });
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
