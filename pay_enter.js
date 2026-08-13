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
  if (!page) { console.log('NO PAGE'); process.exit(1); }

  // 方案1：事件链点击 New Release 第一个卡片
  let r = 'no new release';
  for (let i = 0; i < 6; i++) {
    r = await page.evaluate(() => {
      const cat = [].slice.call(document.querySelectorAll(".category_title")).find(e => (e.innerText || "").indexOf("New Release") >= 0);
      if (!cat) return "no new release";
      const el = cat.querySelector(".swiper-wrap");
      if (!el) return "no card";
      ["pointerdown","mousedown","pointerup","mouseup","click"].forEach(t => el.dispatchEvent(new MouseEvent(t,{bubbles:true,cancelable:true,view:window})));
      return "dispatched";
    }).catch(() => "err");
    if (r === "dispatched") break;
    await page.waitForTimeout(800);
  }
  console.log('ENTER:', r);
  await page.waitForTimeout(2500);
  let st = await page.evaluate(() => JSON.stringify({url:location.href, videos:document.querySelectorAll("video").length})).catch(() => 'lost');
  console.log('STATE:', st);

  // 方案2：未进入播放页 -> 用 API 拿视频 id 列表，逐个 Page.navigate 直到成功
  if (!st.includes('/videos/') || st.includes('"videos":0')) {
    let ids = [];
    const tryApi = (method) => page.evaluate((m) => {
      return fetch("/api/frontend/new-release", { method: m, headers: { "Content-Type": "application/json" }, body: m === "POST" ? "{}" : undefined })
        .then(r => r.json())
        .then(j => { const d = j.data || {}; const l = d.list || []; return l.map(x => x.video_id); })
        .catch(() => []);
    }, method).catch(() => []);
    ids = await tryApi("POST");
    if (!ids.length) ids = await tryApi("GET");
    // 兜底：已知可用 id
    if (!ids.length) ids = [2173];

    const cdp = await browser.contexts()[0].newCDPSession(page);
    let entered = false;
    for (const vid of ids) {
      const target = 'https://' + domains + '/videos/' + vid + '?goBack=Y&episodeNum=1';
      console.log('NAV:', target);
      await cdp.send('Page.navigate', { url: target }).catch(() => {});
      await page.waitForTimeout(3500);
      st = await page.evaluate(() => JSON.stringify({url:location.href, videos:document.querySelectorAll("video").length})).catch(() => 'lost');
      console.log('STATE2:', st);
      if (st.includes('/videos/') && !st.includes('"videos":0')) { entered = true; break; }
    }
    if (!entered) console.log('NO ENTRY');
  }
  await browser.close();
})();
