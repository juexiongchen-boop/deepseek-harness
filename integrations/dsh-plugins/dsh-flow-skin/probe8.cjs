/* 打开最近会话，抓 active 会话态 DOM 结构 + 截图（消息卡选择器侦察） */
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

  // 侧栏点第一个会话（工作区 WorkingFile 应已选中；找会话列表行点击）
  const clicked = await page.evaluate(() => {
    // 常见会话行：sidebar 里可点且带标题的行
    const rows = [...document.querySelectorAll('[data-slot] [role="button"], aside [role="button"], [class*="session"], [class*="Session"]')];
    return rows.length;
  });
  console.log('clickable candidates:', clicked);

  // 尝试键盘之外的办法：直接找会话列表 item 的文本行
  const tryClick = await page.evaluate(() => {
    const all = [...document.querySelectorAll('div,button')];
    const cand = all.find(el => /皮肤|流光|演示|flow/i.test(el.textContent || '') && el.getBoundingClientRect().x < 280 && el.getBoundingClientRect().width < 270 && el.children.length < 4);
    if (cand) { cand.click(); return (cand.textContent || '').slice(0, 30); }
    return null;
  });
  console.log('clicked session:', tryClick);
  await page.waitForTimeout(4000);

  await page.evaluate(() => document.body.setAttribute('data-ds-skin', 'flow-deep'));
  await page.waitForTimeout(2000);

  const probe = await page.evaluate(() => {
    const phases = [...document.querySelectorAll('[data-phase]')].map(e => e.tagName + ':' + e.getAttribute('data-phase'));
    const hoverRoots = document.querySelectorAll('[data-time-hover-root]').length;
    const tails = document.querySelectorAll('[data-turn-tail]').length;
    const md = document.querySelectorAll("[class*='markdown']").length;
    // 取一个 assistant 消息节点的结构链
    let sample = null;
    const mdEl = document.querySelector("[class*='markdown']");
    if (mdEl) {
      const chain = [];
      let el = mdEl;
      while (el && chain.length < 7) {
        chain.push(el.tagName + '.' + String(el.className && el.className.slice ? el.className : '').slice(0, 45) + (el.hasAttribute && el.hasAttribute('data-time-hover-root') ? ' [hover-root]' : '') + (el.hasAttribute && el.hasAttribute('data-turn-tail') ? ' [tail]' : ''));
        el = el.parentElement;
      }
      sample = chain;
    }
    return { phases, hoverRoots, tails, md, sample };
  });
  console.log(JSON.stringify(probe, null, 2));
  await page.screenshot({ path: 'F:\\DeepseekHarness\\WorkingFile\\dsh-flow-skin\\live-active.png' });
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
