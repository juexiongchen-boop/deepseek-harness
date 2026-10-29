// 抓 thinking 流式态：长回答 prompt + 200ms 轮询
const { chromium } = require('playwright-core');
(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: true,
    args: ['--disable-gpu', '--enable-unsafe-swiftshader', '--force-color-profile=srgb'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => console.log('PAGEERROR:', String(e).slice(0, 200)));
  await page.goto('http://127.0.0.1:3080/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  await page.evaluate(() => document.body.setAttribute('data-ds-skin', 'flow-deep'));
  await page.waitForTimeout(1200);
  await page.click('textarea[data-phase]');
  await page.keyboard.type('从1数到40，每个数字单独一行，不要解释');
  await page.keyboard.press('Enter');
  let shot = false;
  for (let i = 0; i < 150; i++) {
    await page.waitForTimeout(200);
    const streaming = await page.evaluate(() => !!document.querySelector('.flow-assistant-card[data-streaming]'));
    if (streaming) {
      // 等边缘流光转到一个有光的角度再截（bdSpin 2.6s 一圈）
      await page.waitForTimeout(650);
      await page.screenshot({ path: 'v2-thinking-live.png', timeout: 60000 });
      console.log('THINKING shot at', i * 200 + 650, 'ms');
      shot = true;
      break;
    }
  }
  if (!shot) console.log('NEVER SAW STREAMING');
  // 等落定
  for (let i = 0; i < 100; i++) {
    await page.waitForTimeout(500);
    const settled = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.flow-assistant-card')];
      return cards.length > 0 && cards.every(c => !c.hasAttribute('data-streaming'));
    });
    if (settled) break;
  }
  await page.waitForTimeout(1500);
  const state = await page.evaluate(() => ({
    ballMid: !!document.querySelector('.dsh-flow-ballZone.mid'),
    ballRect: (() => { const z = document.querySelector('.dsh-flow-ballZone'); if (!z) return null; const b = z.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)].join(','); })(),
    microGone: !document.querySelector('.dsh-flow-micro'),
    microText: (document.querySelector('.dsh-flow-micro') || {}).textContent || null,
  }));
  console.log('STATE', JSON.stringify(state));
  await page.screenshot({ path: 'v2-result-live2.png', timeout: 60000 });
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
