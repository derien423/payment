const { chromium } = require('./_pw_loader.js');
(async () => {
  const cycle = process.argv[2] || 'Weekly';
  const domains = process.argv[3] || 'xiaoxin002.top';
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  let page = null;
  for (const ctx of browser.contexts()) {
    for (const p of ctx.pages()) {
      if (p.url().includes(domains)) { page = p; }
    }
  }
  if (!page) { console.log('NO PAGE'); process.exit(1); }
  const r = await page.evaluate((cyc) => {
    const items = [].slice.call(document.querySelectorAll(".pay-item-box"));
    const w = items.find(i => (i.innerText || "").indexOf(cyc) >= 0);
    if (!w) return "no " + cyc;
    ["pointerdown","mousedown","pointerup","mouseup","click"].forEach(t => w.dispatchEvent(new MouseEvent(t,{bubbles:true,cancelable:true,view:window})));
    return "clicked " + cyc;
  }, cycle);
  console.log('CYCLE:', r);
  await page.waitForTimeout(1200);
  await browser.close();
})();

