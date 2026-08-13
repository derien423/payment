const { chromium } = require('./_pw_loader.js');
const http = require('http');

function detectAll() {
  return new Promise((resolve) => {
    http.get('http://127.0.0.1:9222/json', (res) => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { resolve([]); } });
    }).on('error', () => resolve([]));
  });
}
const findPage = (browser, kw) => {
  for (const ctx of browser.contexts()) for (const p of ctx.pages()) if (p.url().includes(kw)) return p;
  return null;
};
const clickBtn = (page, ...texts) => page.evaluate((list) => {
  const b = [...document.querySelectorAll('button,a,[role=button]')].find(x => {
    const t = (x.innerText || '').trim();
    return list.some(k => t.includes(k));
  });
  if (!b) return 'no btn';
  b.click(); return 'clicked';
}, texts).catch(() => 'err');

(async () => {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  // 轮询找 paypal 页面（最多 15s）
  let page = null;
  for (let i = 0; i < 30 && !page; i++) {
    page = findPage(browser, 'paypal.com');
    if (!page) await new Promise(r => setTimeout(r, 500));
  }
  if (!page) { console.log('NO PAGE'); process.exit(1); }
  await page.waitForTimeout(2000);

  // 登录处理（CDP insertText，适配中英文界面）
  const hasEmail = await page.evaluate(() => !!document.querySelector('#email'));
  const hasPwd = await page.evaluate(() => !!document.querySelector('input[type=password]'));
  console.log('STATE:', JSON.stringify({ email: hasEmail, pwd: hasPwd, url: page.url().slice(0, 60) }));

  const cdp = await browser.contexts()[0].newCDPSession(page).catch(() => null);
  const insert = async (sel, text) => {
    if (!cdp) return;
    // 先聚焦并全选清空已有内容，再覆盖输入（PayPal 预填邮箱时避免重复追加）
    await cdp.send('Runtime.evaluate', { expression: `(function(){var el=document.querySelector('${sel}'); if(!el) return 'no'; el.focus(); el.select(); document.execCommand('delete'); return el.value.length;})()` }).catch(() => {});
    await new Promise(r => setTimeout(r, 300));
    await cdp.send('Input.insertText', { text }).catch(() => {});
  };

  if (hasEmail) {
    await insert('#email', 'sx-duanjuceshi@personal.example.com');
    await page.waitForTimeout(500);
    // 邮箱步：点"下一頁/下一步/Next"（PayPal 繁体中文界面）
    const r = await clickBtn(page, '下一頁', '下一步', 'Next');
    console.log('LOGIN1:', r);
    await page.waitForTimeout(3000);
  }
  // 密码步：兼容"同页直接显示密码框"（邮箱密码同屏）和"分步（下一頁后出现密码框）"两种形态
  const hasPwd2 = await page.evaluate(() => !!document.querySelector('input[type=password]'));
  if (hasPwd2) {
    await insert('input[type=password]', 'Ye123456');
    await page.waitForTimeout(500);
    // 若邮箱和密码同页（未分步），先点登录；若仍在邮箱页则可能还需要再点一次登录
    const r = await page.evaluate(() => {
      const b = document.querySelector('#btnLogin') || [...document.querySelectorAll('button,a,[role=button]')].find(x => {
        const t = (x.innerText || '').trim();
        return t === '登入' || t === '登录' || t === 'Log In';
      });
      if (!b) return 'no login btn';
      b.click(); return 'clicked';
    }).catch(() => 'err');
    console.log('LOGIN2:', r);
    await page.waitForTimeout(6000);
  } else {
    // 邮箱步后未出现密码框：可能是同屏提交模式或页面状态未就绪，重试点下一頁
    const r2 = await clickBtn(page, '下一頁', '下一步', 'Next');
    console.log('LOGIN1B:', r2);
    await page.waitForTimeout(3000);
    const hasPwd3 = await page.evaluate(() => !!document.querySelector('input[type=password]'));
    if (hasPwd3) {
      await insert('input[type=password]', 'Ye123456');
      await page.waitForTimeout(500);
      const r3 = await page.evaluate(() => {
        const b = document.querySelector('#btnLogin') || [...document.querySelectorAll('button,a,[role=button]')].find(x => {
          const t = (x.innerText || '').trim();
          return t === '登入' || t === '登录' || t === 'Log In';
        });
        if (!b) return 'no login btn';
        b.click(); return 'clicked';
      }).catch(() => 'err');
      console.log('LOGIN2B:', r3);
      await page.waitForTimeout(6000);
    }
  }
  console.log('URL:', page.url().slice(0, 80));

  // 审批页：确保选中 JD，点 Agree and Continue
  await page.evaluate(() => {
    const els = [...document.querySelectorAll('button,a,[role=button],div,li,span')];
    const jd = els.find(e => { const t = (e.innerText || '').trim(); return t === 'JD' && e.children.length <= 2; });
    if (jd) { jd.click(); }
  }).catch(() => {});
  await page.waitForTimeout(800);
  const r = await clickBtn(page, 'Agree and Continue', '同意并继续', 'Save and Continue');
  console.log('CONFIRM:', r);
  await page.waitForTimeout(8000);
  const urls = browser.contexts().map(c => c.pages().map(p => p.url().slice(0, 120))).flat();
  console.log('PAGES:', JSON.stringify(urls));
  await browser.close();
})();
