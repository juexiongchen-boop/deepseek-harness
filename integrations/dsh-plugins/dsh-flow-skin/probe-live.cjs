// 真实发一条最小消息，验证 thinking(边缘流光) → result(ANSWER卡) 流转
const { chromium } = require('playwright-core');
(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: true,
    args: ['--disable-gpu', '--enable-unsafe-swiftshader', '--force-color-profile=srgb'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const logs = [];
  page.on('pageerror', e => logs.push('PAGEERROR: ' + String(e).slice(0, 300)));
  await page.goto('http://127.0.0.1:3080/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  await page.evaluate(() => document.body.setAttribute('data-ds-skin', 'flow-deep'));
  await page.waitForTimeout(1500);
  // hero 输入框发消息
  await page.click('textarea[data-phase]');
  await page.keyboard.type('1+1等于几？只回答数字');
  await page.keyboard.press('Enter');
  // 等待流式中的 thinking 卡
  let shot = false;
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(500);
    const streaming = await page.evaluate(() => !!document.querySelector('.flow-assistant-card[data-streaming]'));
    if (streaming && !shot) {
      shot = true;
      await page.screenshot({ path: 'v2-thinking-live.png', timeout: 60000 });
      console.log('THINKING shot at', i * 500, 'ms');
    }
    const settled = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.flow-assistant-card')];
      return cards.length > 0 && cards.every(c => !c.hasAttribute('data-streaming'));
    });
    if (shot && settled) break;
  }
  await page.waitForTimeout(1500);
  const state = await page.evaluate(() => ({
    cards: document.querySelectorAll('.flow-assistant-card').length,
    streamingLeft: document.querySelectorAll('.flow-assistant-card[data-streaming]').length,
    answerTags: [...document.querySelectorAll('.flow-card-tag')].map(n => n.textContent),
    haloOpacity: document.querySelector('.dsh-flow-haloRing') ? getComputedStyle(document.querySelector('.dsh-flow-haloRing')).opacity : null,
    arcNodes: [...document.querySelectorAll('.dsh-flow-arcnode')].map(n => n.textContent),
    cardAnim: (document.querySelector('.flow-assistant-card') ? getComputedStyle(document.querySelector('.flow-assistant-card'), '::after').animationName : null),
  }));
  console.log('STATE', JSON.stringify(state));
  await page.screenshot({ path: 'v2-result-live.png', timeout: 60000 });
  console.log('ERRS:', logs.join('\n') || '(none)');
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
