const { chromium } = require('./_pw_loader.js');
(async () => {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const origins = ['https://zzytest.top', 'https://xiaoxin002.top', 'https://www.sandbox.paypal.com', 'https://www.paypal.com', 'https://accounts.google.com', 'https://pay.google.com', 'https://payments.google.com', 'https://checkout.stripe.com'];
  const res = [];
  for (const ctx of browser.contexts()) {
    let cdp = null;
    try { cdp = await ctx.newCDPSession(ctx.pages()[0]); } catch (e) {}
    if (cdp) {
      try { await cdp.send('Network.clearBrowserCookies'); res.push('cookies'); } catch (e) {}
      for (const o of origins) {
        try { await cdp.send('Storage.clearDataForOrigin', { origin: o, storageTypes: 'all' }); res.push(o.replace('https://','')); } catch (e) {}
      }
    }
  }
  // 兜底：JS 清 localStorage/sessionStorage
  for (const ctx of browser.contexts()) for (const p of ctx.pages()) {
    try { await p.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }).catch(()=>{}); } catch (e) {}
  }
  console.log('CLEARED:', JSON.stringify(res));
  await browser.close();
})();
