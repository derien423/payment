const { chromium } = require('./_pw_loader.js');
(async () => {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  let page = null;
  for (const ctx of browser.contexts()) {
    for (const p of ctx.pages()) {
      if (p.url().includes('zzytest.top')) { page = p; }
    }
  }
  if (!page) { console.log('NO PAGE'); process.exit(1); }
  const listOk = await page.evaluate(() => !!document.querySelector('[class*=paypalButtonList]'));
  if (!listOk) { console.log('NO PAY LIST'); await browser.close(); process.exit(1); }
  // 点击 stripe-btn 弹出邮箱框
  await page.evaluate(() => {
    const el = document.querySelector('[class*=paypalButtonList]');
    const b = el ? el.querySelector('button.stripe-btn') : null;
    if (b) ["pointerdown","mousedown","pointerup","mouseup","click"].forEach(t => b.dispatchEvent(new MouseEvent(t,{bubbles:true,cancelable:true,view:window})));
  });
  console.log('STRIPE CLICKED');
  await page.waitForTimeout(1500);
  // 等待邮箱弹窗出现
  let ovReady = false;
  for (let i = 0; i < 8; i++) {
    ovReady = await page.evaluate(() => !!document.querySelector('.stripe-overlay input'));
    if (ovReady) break;
    await page.waitForTimeout(1000);
  }
  console.log('OVERLAY_READY:', ovReady);
  if (!ovReady) { console.log('NO OVERLAY'); await browser.close(); process.exit(1); }
  const mail = process.env.STRIPE_EMAIL || 'derien435@yopmail.com';
  await page.evaluate((m) => {
    const setVal = (i, v) => { const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value'); d.set.call(i, v); i.dispatchEvent(new Event('input',{bubbles:true})); i.dispatchEvent(new Event('change',{bubbles:true})); };
    const inp = document.querySelector('.stripe-overlay input.van-field__control');
    if (inp) setVal(inp, m);
    const btn = document.querySelector('.stripe-overlay button');
    if (btn) ["pointerdown","mousedown","pointerup","mouseup","click"].forEach(t => btn.dispatchEvent(new MouseEvent(t,{bubbles:true,cancelable:true,view:window})));
  }, mail);
  console.log('EMAIL SUBMITTED');
  // 等待 checkout.stripe.com 新标签页出现（最多 20s）
  let sp = null;
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(1000);
    for (const ctx of browser.contexts()) for (const p of ctx.pages()) if (p.url().includes('checkout.stripe.com')) sp = p;
    if (sp) break;
  }
  if (!sp) { console.log('NO STRIPE PAGE'); await browser.close(); process.exit(1); }
  await sp.waitForTimeout(2000);
  await sp.fill('#cardNumber', '4111111111111111');
  await sp.fill('#cardExpiry', '12/31');
  await sp.fill('#cardCvc', '123');
  await sp.fill('#billingName', 'Test User');
  const clicked = await sp.evaluate(() => {
    const b = document.querySelector('button.SubmitButton') || [...document.querySelectorAll('button')].find(x => (x.innerText || '').includes('Pay'));
    if (!b) return 'no pay btn';
    b.click(); return 'clicked';
  });
  console.log('PAY:', clicked);
  await sp.waitForTimeout(6000);
  try { await sp.waitForNavigation({ timeout: 5000 }); } catch(e) {}
  const urls = browser.contexts().map(c => c.pages().map(p => p.url().slice(0,120))).flat();
  console.log('PAGES:', JSON.stringify(urls));
  await browser.close();
})();

