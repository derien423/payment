const { chromium } = require('./_pw_loader.js');
(async () => {
  let browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  let page = null;
  for (const ctx of browser.contexts()) for (const p of ctx.pages()) if (p.url().includes('zzytest.top') && p.url().includes('/videos')) page = p;
  if (!page) { console.log('NO PAGE'); process.exit(1); }
  await page.waitForTimeout(1000);

  // 阶段0：先看是否已有 pay.google.com（上次已登录/已到支付页，跳过点击和登录）
  const findPage = (kw) => {
    for (const ctx of browser.contexts()) for (const p of ctx.pages()) if (p.url().includes(kw)) return p;
    return null;
  };
  let pg = findPage('pay.google.com');
  if (pg) {
    console.log('PAY.GOOGLE EXISTS, skip click & login');
  } else {
    // 阶段1：点击 Gpay iframe（Playwright mouse.click）
    let pos = null;
    for (let i = 0; i < 15; i++) {
      pos = await page.evaluate(() => {
        const f = document.querySelector('#express-checkout-element iframe');
        if (!f) return null;
        const r = f.getBoundingClientRect();
        if (r.width < 50 || r.height < 50) return null; // 等待 Gpay 按钮渲染完成
        return { x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2) };
      }).catch(() => null);
      if (pos && pos.y > 0 && pos.y < 844) break;
      await page.waitForTimeout(600);
    }
    if (!pos) { console.log('NO IFRAME'); process.exit(1); }
    console.log('POS:', JSON.stringify(pos));
    // 移除全屏高 z-index 覆盖层（Gpay 等待提示层 z=9999999、van-overlay、van-popup 空层等），否则点击落在遮罩上
    await page.evaluate(() => {
      const rm = [];
      document.querySelectorAll('div').forEach((d) => {
        const z = parseInt(getComputedStyle(d).zIndex) || 0;
        const r = d.getBoundingClientRect();
        const t = (d.innerText || '');
        if (z >= 2000 && r.width > 300 && r.height > 400 && !t.includes('Weekly') && !t.includes('Monthly') && !t.includes('Quarterly') && !t.includes('Yearly')) rm.push(d);
        else if (t.includes('Complete your payment')) rm.push(d);
      });
      rm.forEach(d => d.remove());
    }).catch(() => {});
    // 等待 iframe 可命中（渲染完成且无覆盖层）
    for (let i = 0; i < 10; i++) {
      const ok = await page.evaluate(() => {
        const f = document.querySelector('#express-checkout-element iframe');
        if (!f) return false;
        const r = f.getBoundingClientRect();
        const top = document.elementFromPoint(r.x + r.width/2, r.y + r.height/2);
        return top && (top.tagName === 'IFRAME' || (top.className || '').toString().includes('express'));
      }).catch(() => false);
      if (ok) break;
      await page.waitForTimeout(500);
    }
    // 点击 Gpay iframe（真实等待完成，超时 8s；不要用短超时，否则弹窗未注册）
    try { await page.mouse.click(pos.x, pos.y, { timeout: 8000 }); } catch (e) { console.log('click wait (ok):', (e.message || '').slice(0, 40)); }
    console.log('GPAY CLICKED');

    // 阶段2：等弹窗出现——优先 accounts.google（需登录）或直接 pay.google（已登录）
    // 用 HTTP /json 实时探测 + 重连取对象（browser.contexts() 对新弹窗有快照延迟，检测不到）
    let gp = null;
    const http = require('http');
    const detectAll = () => new Promise((resolve) => {
      http.get('http://127.0.0.1:9222/json', (res) => {
        let d = ''; res.on('data', c => d += c);
        res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { resolve([]); } });
      }).on('error', () => resolve([]));
    });
    for (let i = 0; i < 30; i++) {
      const targets = await detectAll();
      const hasPay = targets.some(t => t.type === 'page' && t.url.includes('pay.google.com'));
      const hasAcc = targets.some(t => t.type === 'page' && t.url.includes('accounts.google.com'));
      if (hasPay || hasAcc) {
        // 重连拿到新弹窗的 page 对象
        await browser.close();
        browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
        pg = findPage('pay.google.com');
        gp = findPage('accounts.google.com');
        break;
      }
      await new Promise(res => setTimeout(res, 700));
    }
    if (!pg && !gp) { console.log('NO GOOGLE PAGE'); process.exit(1); }
    console.log('STAGE2:', pg ? 'PAY.GOOGLE' : 'LOGIN');

    // 阶段3：若需登录，用 CDP insertText 输邮箱/密码
    if (gp) {
      console.log('GOOGLE PAGE:', gp.url().slice(0, 80));
      const loginCdp = await browser.contexts()[0].newCDPSession(gp).catch(() => null);
      const sendEval = (expr) => loginCdp ? loginCdp.send('Runtime.evaluate', { expression: expr }).catch(() => null) : Promise.resolve(null);
      for (let i = 0; i < 5; i++) {
        const isChooser = await gp.evaluate(() => !!document.querySelector('[data-email]')).catch(() => false);
        if (isChooser) {
          const r = await gp.evaluate(() => {
            const el = document.querySelector('[data-email="derien423@gmail.com"]');
            if (!el) return 'no account';
            el.click(); return 'clicked account';
          });
          console.log('CHOOSER:', r);
          await gp.waitForTimeout(5000).catch(()=>{});
          break;
        }
        const hasId = await gp.evaluate(() => !!document.querySelector('#identifierId')).catch(() => false);
        if (hasId) {
          await sendEval(`document.querySelector('#identifierId').focus(); true`);
          await new Promise(r => setTimeout(r, 300));
          await loginCdp.send('Input.insertText', { text: 'derien423@gmail.com' }).catch(() => {});
          await sendEval(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>{const t=(x.innerText||'').trim();return t==='Next'||t==='下一步'||t.startsWith('Next');});if(b){b.click();return 'ok'}return 'no'})()`);
          await gp.waitForTimeout(3500).catch(()=>{});
        }
        const hasPwd = await gp.evaluate(() => !!document.querySelector('input[type=password]')).catch(() => false);
        if (hasPwd) {
          await sendEval(`document.querySelector('input[type=password]').focus(); true`);
          await new Promise(r => setTimeout(r, 300));
          await loginCdp.send('Input.insertText', { text: 'hechangde' }).catch(() => {});
          await sendEval(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>{const t=(x.innerText||'').trim();return t==='Next'||t==='下一步'||t.startsWith('Next');});if(b){b.click();return 'ok'}return 'no'})()`);
          await gp.waitForTimeout(5000).catch(()=>{});
        }
        break;
      }
    }

    // 阶段4：等 pay.google.com（HTTP /json 探测 + 重连拿最新 page 对象）
    // 阶段4：若登录后跳转才需要等 pay.google.com；已登录则 pg 已就绪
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

  // 阶段5：buyflow + Pay now（JS 点击，移动模拟/iframe 下坐标点击易点偏）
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
  try { await pg.waitForTimeout(10000); } catch(e) {}
  const urls = browser.contexts().map(c => c.pages().map(p => p.url().slice(0,120))).flat();
  console.log('PAGES:', JSON.stringify(urls));
  await browser.close();
})();
