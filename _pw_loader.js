// 自动定位 playwright 模块路径（随脚本文件夹自包含，可移植）
// 优先级：脚本目录 node_modules > PLAYWRIGHT_PATH 环境变量 > 目录链向上探测
function resolvePlaywright() {
  const fs = require('fs');
  const path = require('path');
  const exists = (p) => p && fs.existsSync(path.join(p, 'index.js'));

  // 1. 优先脚本目录下的 node_modules（随文件夹走，复制即用）
  const local = path.join(__dirname, 'node_modules', 'playwright');
  if (exists(local)) return local;

  // 2. 环境变量指定
  if (process.env.PLAYWRIGHT_PATH && exists(process.env.PLAYWRIGHT_PATH)) {
    return process.env.PLAYWRIGHT_PATH;
  }

  // 3. 目录链向上探测 node_modules/playwright
  let d = __dirname;
  for (let i = 0; i < 10; i++) {
    const p = path.join(d, 'node_modules', 'playwright');
    if (exists(p)) return p;
    const parent = path.dirname(d);
    if (parent === d) break;
    d = parent;
  }
  return local;
}
const { chromium } = require(resolvePlaywright());
module.exports = { chromium };
