const { chromium } = require('./_pw_loader.js');
(async () => {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  let page = null;
  for (const ctx of browser.contexts()) {
    for (const p of ctx.pages()) {
      if (p.url().includes('xiaoxin002.top') && p.url().includes('/shopping')) { page = p; }
    }
  }
  if (!page) { console.log('NO PAGE'); process.exit(1); }
  // 绛夊緟琛ㄥ崟娓叉煋瀹屾垚锛坈ard_no input 涓?checkbox 鍑虹幇鍚庡啀濉〃锛岄伩鍏?Vue 娓叉煋绔炴€侊級
  let ready = false;
  for (let i = 0; i < 10; i++) {
    const st = await page.evaluate(() => JSON.stringify({ i: document.querySelectorAll('input[name=card_no]').length, c: document.querySelectorAll('.van-checkbox').length }));
    if (st.includes('"i":1') && st.includes('"c":1')) { ready = true; break; }
    await page.waitForTimeout(1000);
  }
  console.log('FORM_READY:', ready);
  const email = process.env.CARD_EMAIL || 'derien435@yopmail.com';
  await page.evaluate((mail) => {
    const setVal = (i, v) => { const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value'); d.set.call(i, v); i.dispatchEvent(new Event('input',{bubbles:true})); i.dispatchEvent(new Event('change',{bubbles:true})); };
    const map = { card_no:'4111 1111 1111 1111', email: mail, phone:'12345678901', expire_date:'12/31', cvv:'123', zip:'12345', address:'123 Main St' };
    document.querySelectorAll('input').forEach(i => { if (i.name && map[i.name]) setVal(i, map[i.name]); });
    document.querySelectorAll('input:not([name])').forEach(i => { const ph = i.placeholder || ''; if (ph.indexOf('First')>=0) setVal(i,'Test'); else if (ph.indexOf('Last')>=0) setVal(i,'User'); });
  }, email);
  await page.waitForTimeout(800);
  let chk = await page.evaluate(() => JSON.stringify([...document.querySelectorAll('.van-checkbox')].map(c => c.getAttribute('aria-checked'))));
  if (chk.indexOf('true') < 0) {
    await page.evaluate(() => { const c = document.querySelector('.van-checkbox'); if (c) ["pointerdown","mousedown","pointerup","mouseup","click"].forEach(t => c.dispatchEvent(new MouseEvent(t,{bubbles:true,cancelable:true,view:window}))); });
    await page.waitForTimeout(500);
  }
  console.log('CHK:', chk);
  const responses = [];
  page.on('response', async (resp) => {
    if (resp.url().includes('/api/subscribe/create')) { let b=''; try{b=await resp.text();}catch(e){} responses.push(b.slice(0,200)); }
  });
  // 鎸佺画閲嶈瘯 Pay Now锛岀洿鍒版敹鍒?code:0 鎴栬揪鍒版渶澶ф鏁帮紙澶勭悊 50012 too quickly 闄愭祦锛?  let ok = false;
  for (let attempt = 0; attempt < 4; attempt++) {
    const clicked = await page.evaluate(() => {
      document.querySelectorAll('.van-overlay,.van-popup,.van-toast,.van-loading').forEach(o => o.remove());
      const b = [...document.querySelectorAll('button.van-button')].find(x => (x.innerText || '').includes('Pay Now'));
      if (!b) return 'no pay btn';
      b.click(); return 'clicked';
    });
    console.log(`PAY_ATTEMPT${attempt}:`, clicked);
    await page.waitForTimeout(attempt === 0 ? 5000 : 7000);
    const resp = responses[responses.length - 1] || '';
    if (resp.includes('"code":0')) { ok = true; break; }
    if (!page.url().includes('/shopping')) { break; }
    if (resp.includes('50012')) { console.log('  [闄愭祦] waiting before retry...'); await page.waitForTimeout(3000); }
  }
  console.log('OK:', ok);
  console.log('RESP:', JSON.stringify(responses));
  console.log('URL:', page.url().slice(0,120));
  await browser.close();
})();
