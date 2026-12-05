// 打开一个已存在会话，验证 active 态：消息卡 / 弧导航 / 光环 / 波形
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

  // 展开侧栏工作区列表，找第一个可点的会话项
  const clicked = await page.evaluate(() => {
    const items = [...document.querySelectorAll('.mdmLLW_listArea *')].filter(n => {
      const b = n.getBoundingClientRect();
      return b.height >= 24 && b.height <= 48 && b.width > 100 && (n.textContent || '').trim().length > 1 && n.children.length <= 6;
    });
    // 优先含会话标题特征的行（排除纯图标按钮）
    const cand = items.filter(n => !/^(搜索|新建|工作区)$/.test((n.textContent || '').trim()));
    return cand.slice(0, 8).map(n => ({ cls: String(n.className).slice(0, 50), text: (n.textContent || '').trim().slice(0, 30) }));
  });
  console.log('CANDIDATES', JSON.stringify(clicked, null, 1));
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
