// 点击项目行展开 → 找会话项 → 打开会话 → 验证 active 态渲染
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

  // 点击第一个项目行展开
  await page.click('.xoPAlG_projectRow');
  await page.waitForTimeout(1500);
  const rows = await page.evaluate(() => {
    return [...document.querySelectorAll('.mdmLLW_listArea *')].filter(n => {
      const b = n.getBoundingClientRect();
      return b.height >= 24 && b.height <= 48 && b.width > 100 && (n.textContent || '').trim().length > 3;
    }).slice(0, 20).map(n => ({ cls: String(n.className).slice(0, 60), text: (n.textContent || '').trim().slice(0, 36) }));
  });
  console.log('ROWS', JSON.stringify(rows, null, 1));
  await page.screenshot({ path: 'probe-expand.png', timeout: 60000 });
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
