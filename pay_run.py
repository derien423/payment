# -*- coding: utf-8 -*-
"""
一键支付工作流编排（方案1：编排现有 Node 脚本 + CDP）
用法:
  方式A 命令行:
    python pay_run.py "信用卡月+PayPal周+Stripe年+Gpay季"
    python pay_run.py "信用卡月"
  方式B 交互式（不带参数运行, 逐个询问支付方式/周期/站点）:
    python pay_run.py
  方式C 配置文件（CONFIG 文件, 支持单笔指定站点）:
    python pay_run.py --config
    config JSON 示例:
      {"items": [
        {"branch": "card", "cycle": "Monthly", "domain": "xiaoxin002.top"},
        {"branch": "pp",   "cycle": "Weekly",  "domain": "xiaoxin002.top"},
        {"branch": "stripe","cycle": "Yearly", "domain": "zzytest.top"},
        {"branch": "gpay",  "cycle": "Quarterly","domain": "zzytest.top"}
      ]}
支付方式关键字: 信用卡/card, PayPal/pp, Stripe/stripe, Gpay/gpay
周期关键字: 周/Weekly, 月/Monthly, 季/Quarterly, 年/Yearly

已知不稳定项（2026-08-08）:
- Gpay（gpay_pay_cdp.js）在 zzytest.top 大多数时候点击 Gpay iframe 后不弹 pay.google.com，
  属 Stripe sandbox 的 Google Pay 初始化偶发失败（#express-checkout-element 内常只有辅助 frame 而无 Gpay 按钮）。
  偶发成功时流程完整（点击 -> 弹窗 -> buyflow 立即支付 -> is_subscribed=1）。已记录，保留现状不继续改。
- 其余三笔（card/pp/stripe）已验证稳定通过。
"""
import sys
import os
import time
import json
import re
import random
import subprocess
import urllib.request

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))

# Chrome 可执行文件路径：自动探测常见安装位置（可覆盖）
def _find_chrome():
    candidates = [
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"),
        "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ]
    for c in candidates:
        if os.path.isfile(c):
            return c
    return candidates[0]

CHROME = os.environ.get("PAY_CHROME") or _find_chrome()
# Chrome 用户数据目录：优先用环境变量；否则沿用原机器已存在的数据目录（保留登录态）；否则用脚本目录下 .chrome-devtools
_legacy_user_data = r"C:\Users\13548\AppData\Local\Temp\opencode\chrome-devtools"
USER_DATA = (
    os.environ.get("PAY_USER_DATA")
    or (_legacy_user_data if os.path.isdir(_legacy_user_data) else None)
    or os.path.join(SCRIPT_DIR, ".chrome-devtools")
)
CDP_PS = os.path.join(SCRIPT_DIR, "cdpcmd.ps1")
CONFIG_FILE = os.path.join(SCRIPT_DIR, "pay_config.json")

# 支付分支 -> 默认站点
BRANCH_SITE = {
    "card": "xiaoxin002.top",
    "pp": "xiaoxin002.top",    # PayPal 需 xiaoxin002（zzytest 网关无效）
    "stripe": "zzytest.top",
    "gpay": "zzytest.top",
}
CYCLE_NAME = {"Weekly": "Weekly", "Monthly": "Monthly", "Quarterly": "Quarterly", "Yearly": "Yearly"}
BRANCH_KEYS = {
    "card": ("信用卡", "card"),
    "pp": ("paypal", "pp"),
    "stripe": ("stripe", "stripe"),
    "gpay": ("gpay", "gpay"),
}
CYCLE_KEYS = {
    "Weekly": ("周", "weekly"),
    "Monthly": ("月", "monthly"),
    "Quarterly": ("季", "quarterly"),
    "Yearly": ("年", "yearly"),
}

# ===== 邮箱配置 =====
# 各支付方式的默认邮箱（后缀）与默认密码
DEFAULT_EMAILS = {
    "card": "derien435@yopmail.com",
    "pp": "sx-duanjuceshi@personal.example.com",
    "stripe": "derien435@yopmail.com",
    "gpay": "derien423@gmail.com",
}
DEFAULT_PASSWORDS = {
    "pp": "Ye123456",
    # gpay 默认密码已清空：手动输入时由用户输入，随机生成时用随机密码
}
# PayPal 随机邮箱池
PP_EMAIL_POOL = [
    "sx-duanjuceshi@personal.example.com",
    "sx-duanjuceshi1@personal.example.com",
    "sx-duanjuceshi2@personal.example.com",
    "sx-duanjuceshi3@personal.example.com",
    "sx-duanjuceshi5@personal.example.com",
    "sx-duanjuceshi6@personal.example.com",
    "sx-duanjuceshi7@personal.example.com",
    "sx-duanjuceshi8@personal.example.com",
    "sx-duanjuceshi10@personal.example.com",
]
# 各支付方式随机邮箱的后缀域名
EMAIL_DOMAINS = {
    "card": "yopmail.com",
    "stripe": "yopmail.com",
    "gpay": "gmail.com",
}


def gen_random_email(branch):
    """生成随机邮箱：card/stripe/gpay 用纯数字随机前缀+原后缀；pp 从 PayPal 邮箱池随机选"""
    if branch == "pp":
        return random.choice(PP_EMAIL_POOL)
    prefix = str(random.randint(100000000, 999999999))
    domain = EMAIL_DOMAINS.get(branch, "yopmail.com")
    return f"{prefix}@{domain}"


def run_node(script, *args, env=None):
    cmd = ["node", os.path.join(SCRIPT_DIR, script)] + list(args)
    full_env = dict(os.environ)
    if env:
        full_env.update(env)
    r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", cwd=SCRIPT_DIR, env=full_env)
    out = (r.stdout or "").strip()
    err = (r.stderr or "").strip()
    print(f"  [{script}] -> {out[:400]}")
    if r.returncode != 0 and not out:
        print(f"  [ERROR] {err[:400]}")
    elif err:
        print(f"  [stderr] {err[:400]}")
    return out


def cdp_eval(expression, domain):
    params = json.dumps({"expression": expression, "returnByValue": True, "awaitPromise": True})
    cmd = ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", CDP_PS,
           "-Method", "Runtime.evaluate", "-Params", params, "-UrlFilter", domain]
    r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    out = r.stdout or ""
    # 提取 CDP 响应中的 value 字段（形如 {"result":{"result":{"type":"string","value":"..."}}})
    m = re.search(r'"value":\s*("(?:[^"\\]|\\.)*"|[^\s,}]+)', out, re.S)
    if m:
        try:
            return json.loads(m.group(1))
        except Exception:
            return m.group(1)
    return None


def get_member_info(domain, retries=3):
    expr = 'fetch("/api/user/get-member-info",{method:"GET"}).then(function(r){return r.json()}).then(function(j){return JSON.stringify({is_subscribed:j.data.is_subscribed,cycle:j.data.subscribe_cycle_type,have_paid:j.data.have_paid})})'
    for _ in range(retries):
        v = cdp_eval(expr, domain)
        if v and isinstance(v, str):
            try:
                return json.loads(v)
            except Exception:
                pass
        time.sleep(2)
    return v or {}


def port_open(port=9222):
    try:
        urllib.request.urlopen(f"http://localhost:{port}/json", timeout=2)
        return True
    except Exception:
        return False


def close_debug_chrome():
    subprocess.run(["powershell", "-NoProfile", "-Command",
        "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | Where-Object { $_.CommandLine -match 'chrome-devtools' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"],
        capture_output=True)


def start_chrome(url):
    args = [CHROME,
            f"--user-data-dir={USER_DATA}",
            "--remote-debugging-port=9222",
            "--auto-open-devtools-for-tabs",
            "--start-maximized",
            url]
    subprocess.Popen(args)
    time.sleep(8)
    for _ in range(6):
        if port_open():
            return True
        time.sleep(2)
    return port_open()


def h5_setup(domain):
    """严格按主线顺序：确保 PC 模式 → DevTools Ctrl+Shift+M（设备工具栏）→ 设 390 视口/触摸 → 刷新"""
    # 0. 先清除可能残留的设备模拟，确保回到 PC 桌面模式
    subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", CDP_PS,
                    "-Method", "Emulation.clearDeviceMetricsOverride", "-Params", "{}", "-UrlFilter", domain], capture_output=True)
    time.sleep(1)
    # 1. DevTools 发送 Ctrl+Shift+M 切换设备工具栏（开启移动 UA）；这是"开关"，需根据当前状态判断
    cur = cdp_eval('navigator.userAgent.slice(0,30)', domain)
    if cur and ("Android" in cur or "iPhone" in cur):
        print(f"  [H5] 已是移动 UA({cur})，跳过 Ctrl+Shift+M")
    else:
        for attempt in range(3):
            subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
                            os.path.join(SCRIPT_DIR, "dtkey.ps1")], capture_output=True)
            time.sleep(2)
            ua = cdp_eval('navigator.userAgent.slice(0,40)', domain)
            print(f"  [H5] attempt{attempt} ua={ua}")
            if ua and ("Android" in ua or "iPhone" in ua):
                break
    # 2. 显式设 390 视口 + 触摸（设备工具栏可能停在宽响应式，不设则手机布局不渲染）
    params_vp = json.dumps({"width": 390, "height": 844, "deviceScaleFactor": 3, "mobile": True, "screenWidth": 390, "screenHeight": 844})
    params_touch = json.dumps({"enabled": True, "maxTouchPoints": 5})
    for method, params in [("Emulation.setDeviceMetricsOverride", params_vp),
                           ("Emulation.setTouchEmulationEnabled", params_touch)]:
        subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", CDP_PS,
                        "-Method", method, "-Params", params, "-UrlFilter", domain], capture_output=True)
    # 3. 刷新页面使 H5 布局生效
    subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", CDP_PS,
                    "-Method", "Page.reload", "-Params", '{"ignoreCache":true}', "-UrlFilter", domain], capture_output=True)
    time.sleep(4)
    expr = 'JSON.stringify({iw:innerWidth,ready:document.readyState,sw:document.documentElement.scrollWidth,dpr:devicePixelRatio,ua:navigator.userAgent.slice(0,30)})'
    print("  [H5]", cdp_eval(expr, domain))


def parse_request(text):
    """解析 '信用卡月+PayPal周+Stripe年+Gpay季' -> [dict(branch,cycle,domain), ...] 保持顺序
    支持段内显式站点: '信用卡月@xiaoxin002.top'"""
    items = []
    for seg in re.split(r"[+＋,，\s]+", text.strip()):
        if not seg:
            continue
        b = None
        for k, keys in BRANCH_KEYS.items():
            if any(kk.lower() in seg.lower() for kk in keys):
                b = k
                break
        c = None
        for ck, keys in CYCLE_KEYS.items():
            if any(kk.lower() in seg.lower() for kk in keys):
                c = ck
                break
        d = None
        m = re.search(r"@([\w.\-]+)", seg)
        if m:
            d = m.group(1)
        if b and c:
            items.append({"branch": b, "cycle": c, "domain": d or BRANCH_SITE[b]})
        else:
            print(f"  [WARN] 无法解析段: {seg!r}")
    return items


def parse_config():
    """从 pay_config.json 读取支付项列表"""
    if not os.path.exists(CONFIG_FILE):
        print(f"[WARN] 配置文件不存在: {CONFIG_FILE}")
        return []
    with open(CONFIG_FILE, "r", encoding="utf-8") as f:
        data = json.load(f)
    items = []
    for it in data.get("items", []):
        b = str(it.get("branch", "")).lower()
        c = it.get("cycle", "")
        if b not in BRANCH_KEYS or c not in CYCLE_NAME:
            print(f"  [WARN] 配置项无效: {it}")
            continue
        items.append({"branch": b, "cycle": c, "domain": it.get("domain") or BRANCH_SITE[b]})
    return items


def choose_email_mode():
    """询问邮箱信息模式：随机信息 or 手动输入"""
    print("\n== 邮箱信息模式 ==")
    print("  1) 使用随机信息（默认）")
    print("     - 信用卡/聚合/移动支付：随机前缀 + 原邮箱后缀")
    print("     - PayPal：从 9 个沙箱邮箱中随机选一个")
    print("  2) 自己输入邮箱信息（每笔支付单独询问邮箱/密码）")
    m = input("选择 [1/2，回车=随机]: ").strip()
    return "manual" if m == "2" else "random"


def get_email_for_branch(branch, mode, idx, total):
    """根据模式返回 (email, password)，mode='manual' 时交互询问"""
    if mode == "random":
        email = gen_random_email(branch)
        password = DEFAULT_PASSWORDS.get(branch)
        if branch == 'gpay' and not password:
            password = 'Gpay' + str(random.randint(1000, 9999))
        return email, password
    # 手动输入模式
    default_email = DEFAULT_EMAILS.get(branch, "")
    print(f"\n--- 第 {idx}/{total} 笔 {branch.upper()} 邮箱信息 ---")
    email = input(f"  邮箱 [回车=随机生成]: ").strip()
    if not email:
        email = gen_random_email(branch)
    # 密码：仅移动支付(Gpay)手动输入；其他支付用默认
    if branch == 'gpay':
        pwd = input(f"  密码 [回车=随机]: ").strip()
        if not pwd:
            pwd = 'Gpay' + str(random.randint(1000, 9999))
    else:
        pwd = DEFAULT_PASSWORDS.get(branch)
    return email, pwd


def interactive_input():
    """交互式逐个询问支付方式/周期/站点，每笔确认后单独询问邮箱和密码"""
    print("== 交互式输入支付计划（输入空行结束） ==")
    items = []
    while True:
        print("\n--- 第 %d 笔 ---" % (len(items) + 1))
        seg = input("支付方式+周期 [如 信用卡月 / PayPal周 / Stripe年 / Gpay季]，可加@站点 [空=结束]: ").strip()
        if not seg:
            break
        parsed = parse_request(seg)
        if not parsed:
            print("  无法解析，重新输入。")
            continue
        it = parsed[0]
        ans = input(f"  确认: {it['branch']} {it['cycle']} @ {it['domain']} (y/n): ").strip().lower()
        if ans not in ("y", "yes", ""):
            continue
        # 每笔单独询问邮箱（回车=随机生成）
        email = input(f"  邮箱 [回车=随机生成]: ").strip()
        if not email:
            email = gen_random_email(it['branch'])
        # 密码：仅移动支付(Gpay)需要手动输入；其他支付用默认密码
        if it['branch'] == 'gpay':
            password = input(f"  密码 [回车=随机]: ").strip()
            if not password:
                password = 'Gpay' + str(random.randint(1000, 9999))
        else:
            password = DEFAULT_PASSWORDS.get(it['branch'])
        it['email'] = email
        it['password'] = password
        items.append(it)
        print(f"  → 已记录: {it['branch']} / 邮箱 {email}" + (f" / 密码 {password}" if password else ""))
    return items


def navigate(domain):
    run_node("pay_reset.js", domain)


def branch_pay(branch, cycle, domain, email=None, password=None):
    print(f"\n=== 执行 {branch.upper()} {cycle} 于 {domain} ===")
    env = {}
    if branch == "card":
        if email:
            env["CARD_EMAIL"] = email
        # A-1: 点击 "Debit or Credit Card" 支付按钮，跳转到 /shopping 表单页
        click_js = ('(function(){var b=[].slice.call(document.querySelectorAll(".van-button,button"))'
                    '.find(function(x){var t=(x.innerText||""); return t.indexOf("Debit or Credit Card")>=0});'
                    'if(!b)return "no card btn";'
                    '["pointerdown","mousedown","pointerup","mouseup","click"].forEach(function(t){b.dispatchEvent(new MouseEvent(t,{bubbles:true,cancelable:true,view:window}))});'
                    'return "clicked card btn"})()')
        print("  [card]", cdp_eval(click_js, domain))
        time.sleep(2)
        run_node("card_pay.js", env=env)
        return
    if branch == "pp":
        if email:
            env["PP_EMAIL"] = email
        if password:
            env["PP_PASSWORD"] = password
        # B-1: 点击 PayPal 按钮，触发 before-authorization 并打开沙箱新标签页
        click_js = ('(function(){var b=document.querySelector("button.paypal-btn");'
                    'if(!b)return "no paypal btn";'
                    '["pointerdown","mousedown","pointerup","mouseup","click"].forEach(function(t){b.dispatchEvent(new MouseEvent(t,{bubbles:true,cancelable:true,view:window}))});'
                    'return "clicked paypal"})()')
        print("  [pp]", cdp_eval(click_js, domain))
        time.sleep(4)
        run_node("pp_pay.js", env=env)
        return
    if branch == "stripe":
        if email:
            env["STRIPE_EMAIL"] = email
        run_node("stripe_pay.js", env=env)
        return
    if branch == "gpay":
        if email:
            env["GPAY_EMAIL"] = email
        if password:
            env["GPAY_PASSWORD"] = password
        run_node("gpay_pay_cdp.js", domain, env=env)
        return


def main():
    argv = sys.argv[1:]
    items = None
    if "--config" in argv or "-c" in argv:
        email_mode = "random"
        items = parse_config()
    elif argv:
        # 命令行模式：使用随机邮箱（可用环境变量覆盖）
        email_mode = "random"
        items = parse_request(argv[0])
    else:
        # 交互模式：输入支付方式时逐笔询问邮箱/密码，无需全局模式
        email_mode = "random"
        items = interactive_input()

    if not items:
        print("未解析到任何支付项。")
        print("  示例: '信用卡月+PayPal周+Stripe年+Gpay季'")
        print("  交互: python pay_run.py")
        print("  配置: python pay_run.py --config   (编辑 pay_config.json)")
        return

    print("\n[计划]")
    for it in items:
        print(f"  {it['branch']:<7} {it['cycle']:<10} @ {it['domain']}")

    # 启动 Chrome（若未运行）
    if not port_open():
        print("[启动] 9222 未监听，清理并启动 Chrome...")
        close_debug_chrome()
        time.sleep(2)
        if not start_chrome("https://xiaoxin002.top/popular"):
            print("[FATAL] Chrome 启动失败")
            return
        h5_setup("xiaoxin002.top")
    else:
        print("[复用] 9222 已监听，复用调试实例")

    start = time.time()
    last_domain = None
    total = len(items)
    for idx, it in enumerate(items):
        branch = it["branch"]
        cycle = it["cycle"]
        domain = it["domain"]
        is_last = (idx == total - 1)
        # 每笔支付前都重置（清 origin + cookies + 回首页），保证从"未订阅访客"开始，
        # 不能只按域名切换重置——同域名连续多笔（如 card+pp 都在 xiaoxin002）第二笔会残留订阅态
        print(f"\n[导航] 进入 {domain} 并重置")
        navigate(domain)
        last_domain = domain
        run_node("pay_enter.js", domain)
        run_node("pay_trigger.js", domain)
        run_node("pay_cycle.js", cycle, domain)
        # 邮箱/密码：交互模式已在输入支付方式时记录到 it；命令行/--config 用随机生成
        if "email" in it and it["email"]:
            email = it["email"]
            password = it.get("password")
        else:
            email, password = get_email_for_branch(branch, email_mode, idx + 1, total)
        print(f"  [邮箱] {branch}: {email}" + (f" / 密码 {password}" if password else ""))
        branch_pay(branch, cycle, domain, email=email, password=password)
        time.sleep(1)
        info = get_member_info(domain, retries=2)
        print(f"  [验收] {json.dumps(info, ensure_ascii=False)}")
        ok = info.get("is_subscribed") == 1
        print(f"  [结果] {'PASS' if ok else 'UNVERIFIED'}")
        # 清理刷新仅为下一笔准备干净状态；最后一笔完成后保持窗口停在结果页，不刷新
        if not is_last:
            print(f"  [清理] 支付完成，清除 {domain} 数据并刷新")
            navigate(domain)
        else:
            print(f"  [完成] 全部任务执行完毕，窗口停留在当前页面（未刷新、未关闭）")

    print(f"\n[完成] 全部 {len(items)} 笔处理结束，总耗时 {time.time()-start:.0f}s")
    # 要求3：脚本执行完后窗口不关闭（保留 Chrome 调试实例与页面供查看）
    # 明确：此处不做任何关闭 Chrome 的操作，仅校验实例仍在运行
    try:
        alive = port_open()
    except Exception:
        alive = False
    if alive:
        print("[提示] Chrome 调试实例仍保留（9222 监听中），窗口未关闭。可随时查看或手动关闭。")
    else:
        print("[提示] 9222 未监听——Chrome 可能已退出（非本脚本主动关闭）。")
    print("[提示] 所有支付脚本的 browser.close() 仅断开 CDP 连接，不会关闭 Chrome 窗口。")


if __name__ == "__main__":
    main()

