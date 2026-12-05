// 导出真实 GUI 的 DOM 结构（侧栏/主区/输入框/浮层），供换肤选择器对账
const { chromium } = require('playwright-core');
(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: true,
    args: ['--disable-gpu', '--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('http://127.0.0.1:3080/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  const outline = await page.evaluate(() => {
    function desc(el, depth) {
      if (!el || depth > 12) return [];
      const cls = (el.className && typeof el.className === 'string') ? '.' + el.className.trim().split(/\s+/).join('.') : '';
      const ds = [...el.attributes].filter(a => a.name.startsWith('data-')).map(a => `[${a.name}="${a.value}"]`).join('');
      const txt = el.childElementCount === 0 ? (el.textContent || '').trim().slice(0, 24) : '';
      let rows = ['  '.repeat(depth) + el.tagName.toLowerCase() + cls + ds + (txt ? ' ⟪' + txt + '⟫' : '')];
      for (const c of el.children) rows = rows.concat(desc(c, depth + 1));
      return rows;
    }
    const roots = document.querySelectorAll('body > div, body > div > div');
    const app = document.querySelector('#root') || document.body.firstElementChild;
    return desc(app, 0).slice(0, 900).join('\n');
  });
  require('fs').writeFileSync('dom-outline.txt', outline);
  console.log('written dom-outline.txt,', outline.split('\n').length, 'lines');
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
