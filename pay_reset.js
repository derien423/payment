const { chromium } = require('./_pw_loader.js');
(async () => {
  const domains = process.argv[2] || 'xiaoxin002.top';
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  let page = null;
  for (const ctx of browser.contexts()) {
    for (const p of ctx.pages()) {
      if (p.url().includes(domains)) { page = p; }
    }
  }
  if (!page) {
    // 鍖归厤涓嶅埌鐩爣鍩熼〉闈細澶嶇敤鐜版湁椤甸潰鐩存帴瀵艰埅锛堣法鍩熷垏鎹級
    for (const ctx of browser.contexts()) {
      for (const p of ctx.pages()) {
        if (p.url().startsWith('http')) { page = p; break; }
      }
      if (page) break;
    }
  }
  if (!page) { console.log('NO PAGE'); process.exit(1); }
  const cdp = await browser.contexts()[0].newCDPSession(page);
  await cdp.send('Storage.clearDataForOrigin', { origin: 'https://' + domains, storageTypes: 'all' });
  // 只清除目标域名的 cookies，保留 Google 登录态（accounts.google.com）
  await page.evaluate((dom) => {
    document.cookie.split(';').forEach(c => {
      const name = c.split('=')[0].trim();
      document.cookie = name + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    });
    localStorage.clear(); sessionStorage.clear();
  }, domains);
  await page.goto('https://' + domains + '/popular?x=' + Date.now(), { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  const info = await page.evaluate(async () => {
    const r = await fetch('/api/user/get-member-info', {method:'GET'});
    const j = await r.json();
    return JSON.stringify({is_subscribed:j.data.is_subscribed, uuid:j.data.uuid, url:location.href, iw:innerWidth});
  });
  console.log('RESET:', info);
  await browser.close();
})();

