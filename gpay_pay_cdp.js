const { chromium } = require('./_pw_loader.js');
const http = require('http');

process.on('unhandledRejection', (err) => { process.stderr.write('UNHANDLED: ' + (err && err.message || err).toString().slice(0, 200) + '\n'); process.exit(1); });
process.on('uncaughtException', (err) => { process.stderr.write('UNCAUGHT: ' + (err && err.message || err).toString().slice(0, 200) + '\n'); process.exit(1); });

function detectAll() {
  return new Promise((resolve) => {
    http.get('http://127.0.0.1:9222/json', (res) => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { resolve([]); } });
    }).on('error', () => resolve([]));
  });
}

(async () => {
  const GMAIL = process.env.GPAY_EMAIL || 'derien423@gmail.com';
  const GPWD  = process.env.GPAY_PASSWORD || 'hechangde';
  const domains = process.argv[2] || 'zzytest.top';
  let browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const findPage = (kw) => {
    for (const ctx of browser.contexts()) for (const p of ctx.pages()) if (p.url().includes(kw)) return p;
    return null;
  };
  let page = null;
  for (const ctx of browser.contexts()) for (const p of ctx.pages()) if (p.url().includes(domains) && p.url().includes('/videos')) page = p;
  if (!page) { console.log('NO PAGE'); process.exit(1); }

  // 阶段0：已存在 pay.google -> 跳过点击与登录
  let pg = findPage('pay.google.com');
  if (pg) {
    console.log('PAY.GOOGLE EXISTS, skip click & login');
  } else {
    // 阶段1：等待 Gpay iframe 渲染完成（最多 12s），再移除可能遮挡的覆盖层
    let pos = null;
    for (let i = 0; i < 20; i++) {
      pos = await page.evaluate(() => {
        const f = document.querySelector('#express-checkout-element iframe');
        if (!f) return null;
        const r = f.getBoundingClientRect();
        if (r.width < 50 || r.height < 50) return null;
        return { x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2) };
      }).catch(() => null);
      if (pos) break;
      await page.waitForTimeout(600);
    }
    if (!pos) { console.log('NO IFRAME'); process.exit(1); }
    console.log('POS:', JSON.stringify(pos));
    // Stripe Gpay 按钮渲染出 iframe 后仍需时间完全初始化，等 3s 再点击（手动验证过的关键等待）
    await new Promise(res => setTimeout(res, 3000));
    // 移除全屏高 z-index 覆盖层（Gpay 等待提示层 z=9999999、空 van-overlay 等），否则点击落在遮罩上
    await page.evaluate(() => {
      const rm = [];
      document.querySelectorAll('div').forEach((d) => {
        const z = parseInt(getComputedStyle(d).zIndex) || 0;
        const r = d.getBoundingClientRect();
        const t = (d.innerText || '');
        if (z >= 2000 && r.width > 300 && r.height > 400 && !t.includes('Weekly') && !t.includes('Monthly') && !t.includes('Quarterly') && !t.includes('Yearly') && !t.includes('Complete')) rm.push(d);
        else if (t.includes('Complete your payment')) rm.push(d);
      });
      rm.forEach(d => d.remove());
    }).catch(() => {});
    // 移除后重新确认坐标仍在视口内
    const pos2 = await page.evaluate(() => {
      const f = document.querySelector('#express-checkout-element iframe');
      if (!f) return pos;
      const r = f.getBoundingClientRect();
      if (r.width < 50 || r.height < 50) return pos;
      return { x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2) };
    }).catch(() => pos);
    if (pos2) pos = pos2;
    console.log('POS2:', JSON.stringify(pos));

    // 阶段2：点击 Gpay -> 探测弹窗 -> 失败重试（最多 3 次）
    // 点击后先 HTTP /json 确认弹窗出现（不立即重连，避免旧连接失效干扰），确认后再重连取对象
    let gp = null;
    let poped = false;
    for (let attempt = 0; attempt < 3 && !poped; attempt++) {
      const clickDone = (async () => {
        try { await page.mouse.click(pos.x, pos.y); return 'ok'; }
        catch (e) { return 'closed:' + (e.message || '').slice(0, 30); }
      })();
      await Promise.race([clickDone, new Promise(res => setTimeout(res, 4000))]);
      console.log('GPAY CLICKED #' + (attempt + 1));
      // 探测弹窗（不重连，纯 HTTP /json）
      for (let i = 0; i < 16; i++) {
        const targets = await detectAll();
        const pay = targets.find(t => t.type === 'page' && t.url.includes('pay.google.com'));
        const acc = targets.find(t => t.type === 'page' && t.url.includes('accounts.google.com'));
        if (pay || acc) {
          // 确认弹窗存在，重连拿 page 对象
          try { await browser.close(); } catch (e) {}
          browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
          pg = findPage('pay.google.com');
          gp = findPage('accounts.google.com');
          poped = true;
          break;
        }
        await new Promise(res => setTimeout(res, 400));
      }
    }
    if (!poped) { console.log('NO GOOGLE PAGE'); process.exit(1); }
    console.log('STAGE2:', pg ? 'PAY.GOOGLE' : 'LOGIN');

    // 阶段3：登录（CDP insertText）
    if (gp) {
      console.log('GOOGLE PAGE:', gp.url().slice(0, 80));
      const loginCdp = await browser.contexts()[0].newCDPSession(gp).catch(() => null);
      const sendEval = (expr) => loginCdp ? loginCdp.send('Runtime.evaluate', { expression: expr }).catch(() => null) : Promise.resolve(null);
      const isChooser = await gp.evaluate(() => !!document.querySelector('[data-email]')).catch(() => false);
      if (isChooser) {
        const r = await gp.evaluate((mail) => {
          const el = document.querySelector('[data-email="' + mail + '"]');
          if (!el) return 'no account';
          el.click(); return 'clicked account';
        }, GMAIL);
        console.log('CHOOSER:', r);
      }
      const hasId = await gp.evaluate(() => !!document.querySelector('#identifierId')).catch(() => false);
      if (hasId) {
        await sendEval(`document.querySelector('#identifierId').focus(); true`);
        await new Promise(r => setTimeout(r, 300));
        await loginCdp.send('Input.insertText', { text: GMAIL }).catch(() => {});
        await sendEval(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>{const t=(x.innerText||'').trim();return t==='Next'||t==='下一步'||t.startsWith('Next');});if(b){b.click();return 'ok'}return 'no'})()`);
        await gp.waitForTimeout(3500).catch(()=>{});
      }
      const hasPwd = await gp.evaluate(() => !!document.querySelector('input[type=password]')).catch(() => false);
      if (hasPwd) {
        await sendEval(`document.querySelector('input[type=password]').focus(); true`);
        await new Promise(r => setTimeout(r, 300));
        await loginCdp.send('Input.insertText', { text: GPWD }).catch(() => {});
        await sendEval(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>{const t=(x.innerText||'').trim();return t==='Next'||t==='下一步'||t.startsWith('Next');});if(b){b.click();return 'ok'}return 'no'})()`);
        await gp.waitForTimeout(5000).catch(()=>{});
      }
    }

    // 阶段4：等 pay.google.com
    for (let i = 0; i < 30 && !pg; i++) {
      const targets = await detectAll();
      if (targets.some(t => t.type === 'page' && t.url.includes('pay.google.com'))) {
        await browser.close();
        browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
        pg = findPage('pay.google.com');
        break;
      }
      await new Promise(res => setTimeout(res, 700));
    }
    if (!pg) { console.log('NO PAY.GOOGLE'); process.exit(1); }
    console.log('PAY.GOOGLE OK');
  }

  // 阶段5：buyflow + Pay now（JS 点击）
  let buy = null;
  for (let i = 0; i < 20; i++) { buy = pg.frames().find(f => f.url().includes('buyflow')); if (buy) break; await pg.waitForTimeout(1000).catch(()=>{}); }
  if (!buy) { console.log('NO BUYFLOW'); process.exit(1); }
  let body = '';
  try { body = await buy.evaluate(() => (document.body ? document.body.innerText : '') || ''); } catch(e) { body = ''; }
  console.log('BUYFLOW:', body.replace(/\n/g, ' | ').slice(0, 150));
  for (let i = 0; i < 15; i++) {
    const clicked = await buy.evaluate(() => {
      const b = [...document.querySelectorAll('button,[role=button]')].find(x => {
        const t = (x.innerText || '').trim().toLowerCase();
        return t.includes('pay now') || t.includes('立即支付') || t.includes('完成购买');
      });
      if (!b) return 'no';
      b.click(); return 'clicked';
    }).catch(() => 'err');
    if (clicked === 'clicked') { console.log('PAY NOW CLICKED'); break; }
    await pg.waitForTimeout(1000).catch(()=>{});
  }
  await pg.waitForTimeout(9000).catch(()=>{});
  console.log('DONE');
  await browser.close();
})();
