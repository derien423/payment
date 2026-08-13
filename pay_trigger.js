const { chromium } = require('./_pw_loader.js');
(async () => {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  let page = null;
  const domains = process.argv[2] || 'xiaoxin002.top';
  for (const ctx of browser.contexts()) {
    for (const p of ctx.pages()) {
      if (p.url().includes(domains)) { page = p; }
    }
  }
  if (!page) { console.log('NO PAGE'); process.exit(1); }
  const r = await page.evaluate(() => {
    const p = [].slice.call(document.querySelectorAll("p")).find(p => (p.innerText || "").trim() === "Episode 2 / 55");
    if (p) { ["pointerdown","mousedown","pointerup","mouseup","click"].forEach(t => p.dispatchEvent(new MouseEvent(t,{bubbles:true,cancelable:true,view:window}))); }
    return p ? "ep2 clicked" : "no ep2";
  });
  console.log('STEP1:', r);
  await page.waitForTimeout(1500);
  const r2 = await page.evaluate(() => {
    const panel = document.querySelector(".van-tab__panel.tree-tab");
    if (!panel) return "no panel";
    const els = [].slice.call(panel.querySelectorAll("p"));
    const locked = els.find(e => e.querySelector(".lock-box,.lock") !== null);
    if (!locked) return "no locked p";
    ["pointerdown","mousedown","pointerup","mouseup","click"].forEach(t => locked.dispatchEvent(new MouseEvent(t,{bubbles:true,cancelable:true,view:window})));
    return "clicked locked:" + (locked.innerText || "").trim().slice(0,8);
  });
  console.log('STEP2:', r2);
  await page.waitForTimeout(2000);
  const payItems = await page.evaluate(() => document.querySelectorAll(".pay-item-box").length);
  console.log('PAY_ITEMS:', payItems);
  await browser.close();
})();

