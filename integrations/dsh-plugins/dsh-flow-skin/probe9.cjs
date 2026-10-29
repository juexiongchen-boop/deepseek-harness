/* 无头打开工作区+最近会话：点「选择工作区」→ 选 WorkingFile → 点第一个会话 → 激活皮肤 → 截图 */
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

  // 1. 点「选择工作区」
  const clicked1 = await page.evaluate(() => {
    const els = [...document.querySelectorAll('button, [role="button"], div')];
    const b = els.find(el => (el.textContent || '').trim() === '选择工作区' || /选择工作区/.test((el.textContent || '').trim()) && (el.textContent || '').length < 12);
    if (b) { b.click(); return true; }
    return false;
  });
  console.log('open ws picker:', clicked1);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'F:\\DeepseekHarness\\WorkingFile\\dsh-flow-skin\\picker.png' });

  // 2. 在弹层里找 WorkingFile 项
  const clicked2 = await page.evaluate(() => {
    const els = [...document.querySelectorAll('button, [role="button"], li, div')];
    const b = els.find(el => /WorkingFile/.test(el.textContent || '') && (el.textContent || '').length < 60);
    if (b) { b.click(); return (b.textContent || '').slice(0, 40); }
    return null;
  });
  console.log('pick workspace:', clicked2);
  await page.waitForTimeout(5000);
  await page.screenshot({ path: 'F:\\DeepseekHarness\\WorkingFile\\dsh-flow-skin\\after-ws.png' });

  // 3. 点侧栏第一个会话行（工作区打开后侧栏会出现会话列表）
  const clicked3 = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('[class*="session" i] [role="button"], [class*="Session"] *, aside li, [data-slot] [role="button"]')];
    for (const r of rows) {
      const t = (r.textContent || '').trim();
      const rect = r.getBoundingClientRect();
      if (rect.x < 290 && rect.width > 80 && t.length > 4 && t.length < 60 && /[一-龥]/.test(t)) { r.click(); return t.slice(0, 40); }
    }
    return null;
  });
  console.log('open session:', clicked3);
  await page.waitForTimeout(6000);

  await page.evaluate(() => document.body.setAttribute('data-ds-skin', 'flow-deep'));
  await page.waitForTimeout(2000);
  const state = await page.evaluate(() => ({
    phases: [...document.querySelectorAll('[data-phase]')].map(e => e.getAttribute('data-phase')),
    md: document.querySelectorAll("[class*='markdown']").length,
    hoverRoots: document.querySelectorAll('[data-time-hover-root]').length,
  }));
  console.log(JSON.stringify(state));
  await page.screenshot({ path: 'F:\\DeepseekHarness\\WorkingFile\\dsh-flow-skin\\live-active.png' });
  await browser.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
