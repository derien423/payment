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
// 多语言通用按钮匹配（不依赖账号映射，直接按界面文本匹配所有语言）
const NEXT_RE = /下一[頁页]|下一步|Next|Continue|Suivant|Continuer|Weiter|weiter/i;
const LOGIN_RE = /登入|登录|Log\s*In|Login|Se\s*connecter|Connexion|Anmelden|Einloggen|Ouvrir\s*une\s*session/i;
const CONFIRM_RE = /Agree\s*and\s*Continue|Save\s*and\s*Continue|同意[並并]?繼續|同意[並并]?继续|Accepter\s*et\s*continuer|Zustimmen\s*und\s*weiter|Bestätigen|bestätigen|Fortfahren|確認|确认/i;
const clickNext = (page) => page.evaluate((re) => {
  const b = [...document.querySelectorAll('button,a,[role=button]')].find(x => re.test(x.innerText || ''));
  if (!b) return 'no btn';
  b.click(); return 'clicked';
}, NEXT_RE).catch(() => 'err');
const clickLogin = (page) => page.evaluate((re) => {
  const b = document.querySelector('#btnLogin') || [...document.querySelectorAll('button,a,[role=button]')].find(x => re.test(x.innerText || ''));
  if (!b) return 'no login btn';
  b.click(); return 'clicked';
}, LOGIN_RE).catch(() => 'err');
const clickConfirm = (page) => page.evaluate((re) => {
  const b = document.querySelector('#consentButton') || [...document.querySelectorAll('button,a,[role=button]')].find(x => re.test(x.innerText || ''));
  if (!b) return 'no confirm btn';
  b.click(); return 'clicked: ' + (b.innerText || '').trim().slice(0, 30);
}, CONFIRM_RE).catch(() => 'err');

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

  const PP_EMAIL = process.env.PP_EMAIL || 'sx-duanjuceshi@personal.example.com';
  const PP_PASSWORD = process.env.PP_PASSWORD || 'Ye123456';

  // 登录处理（CDP insertText）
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
    await insert('#email', PP_EMAIL);
    await page.waitForTimeout(500);
    // 邮箱步：点"下一步"（多语言）
    const r = await clickNext(page);
    console.log('LOGIN1:', r);
    await page.waitForTimeout(3000);
  }
  // 密码步：兼容"同页直接显示密码框"和"分步（下一步后出现密码框）"两种形态
  const hasPwd2 = await page.evaluate(() => !!document.querySelector('input[type=password]'));
  if (hasPwd2) {
    await insert('input[type=password]', PP_PASSWORD);
    await page.waitForTimeout(500);
    // 若邮箱和密码同页（未分步），先点登录；若仍在邮箱页则可能还需要再点一次登录
    const r = await clickLogin(page);
    console.log('LOGIN2:', r);
    await page.waitForTimeout(6000);
  } else {
    // 邮箱步后未出现密码框：重试下一步
    const r2 = await clickNext(page);
    console.log('LOGIN1B:', r2);
    await page.waitForTimeout(3000);
    const hasPwd3 = await page.evaluate(() => !!document.querySelector('input[type=password]'));
    if (hasPwd3) {
      await insert('input[type=password]', PP_PASSWORD);
      await page.waitForTimeout(500);
      const r3 = await clickLogin(page);
      console.log('LOGIN2B:', r3);
      await page.waitForTimeout(6000);
    }
  }
  console.log('URL:', page.url().slice(0, 80));

  // 审批页：确保选中 JD，点确认（多语言）
  await page.evaluate(() => {
    const els = [...document.querySelectorAll('button,a,[role=button],div,li,span')];
    const jd = els.find(e => { const t = (e.innerText || '').trim(); return t === 'JD' && e.children.length <= 2; });
    if (jd) { jd.click(); }
  }).catch(() => {});
  await page.waitForTimeout(800);
  const r = await clickConfirm(page);
  console.log('CONFIRM:', r);
  await page.waitForTimeout(8000);
  const urls = browser.contexts().map(c => c.pages().map(p => p.url().slice(0, 120))).flat();
  console.log('PAGES:', JSON.stringify(urls));
  await browser.close();
})();
