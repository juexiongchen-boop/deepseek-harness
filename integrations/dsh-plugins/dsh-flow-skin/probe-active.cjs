// 打开已有会话验证 active 态：消息卡 / 弧导航 / 光环 / 波形 / turn-tail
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
  await page.click('.xoPAlG_projectRow');
  await page.waitForTimeout(1200);
  await page.click('.xoPAlG_sessionRow');
  await page.waitForTimeout(4000);
  const state = await page.evaluate(() => {
    const qa = (s) => document.querySelectorAll(s).length;
    return {
      phase: (document.querySelector('[data-phase]') || {}).getAttribute ? document.querySelector('[data-phase]').getAttribute('data-phase') : null,
      flowUserCards: qa('.flow-user-card'),
      flowAssistantCards: qa('.flow-assistant-card'),
      officialUserBubbles: qa('.dsl-user-bubble'),
      arcNav: qa('.dsh-flow-arcnav'),
      arcNodes: qa('.dsh-flow-arcnode'),
      haloOpacity: (document.querySelector('.dsh-flow-haloRing') ? getComputedStyle(document.querySelector('.dsh-flow-haloRing')).opacity : null),
      turnTails: qa('[data-turn-tail]'),
      toolCalls: qa("[data-chat-flow-kind='tool-call']"),
      wave: qa('.dsh-flow-wave'),
    };
  });
  console.log('STATE', JSON.stringify(state));
  await page.screenshot({ path: 'v2-active.png', timeout: 60000 });
  // 滚到底部再截一张（最新消息+turn-tail）
  await page.evaluate(() => { const s = document.querySelector('[data-conversation-scroll]'); if (s) s.scrollTop = s.scrollHeight; });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: 'v2-active-bottom.png', timeout: 60000 });
  console.log('LOGS:', logs.filter(l => /error|ERROR|flow|skin/i.test(l)).slice(0, 12).join('\n') || '(none)');
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
