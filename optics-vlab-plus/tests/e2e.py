"""端到端：像学生一样走完 26 步，检查每步可完成、评分可加总、报告可提交。
用法：python tests/e2e.py http://localhost:8910 [截图目录]
需要 playwright 与 Chromium（CHROME 环境变量可指定可执行文件）。"""
import os, re, sys, time
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8910'
SHOT = sys.argv[2] if len(sys.argv) > 2 else None
CHROME = os.environ.get('CHROME')

def slider(pg, sel, val):
    pg.eval_on_selector(sel, "(e,v)=>{e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));}", str(val))

def nxt(pg, step, timeout=60):
    t0 = time.time()
    # 下一步按钮不再拦人；以“本步操作已完成”状态作为每步做完的判据
    while 'ok' not in (pg.get_attribute('#stepStatus', 'class') or ''):
        if time.time() - t0 > timeout: raise RuntimeError(f'第 {step} 步无法完成：{pg.inner_text("#controls")[:300]}')
        time.sleep(0.2)
    if SHOT: pg.screenshot(path=f'{SHOT}/e2e-{step:02d}.png')
    pg.click('#btnNext'); time.sleep(0.6)

def click_until_ok(pg, sel):
    for b in pg.query_selector_all(sel):
        b.click(); time.sleep(0.1)
        if 'ok' in (pg.get_attribute('#fb', 'class') or ''): return True
    return False

with sync_playwright() as p:
    args = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
    b = p.chromium.launch(executable_path=CHROME, args=args) if CHROME else p.chromium.launch(args=args)
    pg = b.new_page(viewport={'width': 1440, 'height': 860})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    pg.goto(BASE + '/lab.html?name=E2E测试')
    pg.wait_for_selector('#bootGo:not([disabled])', timeout=20000); pg.click('#bootGo'); time.sleep(2)
    T = time.time()
    # 1
    for a in (55, 62, 72): slider(pg, '#inc', a); time.sleep(0.1)
    nxt(pg, 1)
    # 2
    pg.click('#gl button[data-k="N-BK7"]'); pg.click('#gl button[data-k="N-SF11"]'); pg.click('#ans button[data-k="N-SF11"]'); nxt(pg, 2)
    # 3
    click_until_ok(pg, '#rg button'); nxt(pg, 3)
    # 4
    for h in (-50, 0, 80): slider(pg, '#h', h); time.sleep(0.1)
    pg.click('#ans button[data-v="blue"]'); nxt(pg, 4)
    # 5
    for a in (0.3, 1.5, 0.7): slider(pg, '#pin', a); time.sleep(0.1)
    pg.click('#pick'); nxt(pg, 5)
    # 6
    pg.click('#na button[data-v="0.95"]'); pg.fill('#d', '0.188'); pg.click('#vd button[data-v="yes"]'); nxt(pg, 6)
    # 7
    pg.click('#sm button[data-v="step"]'); slider(pg, '#h', -20); pg.click('#place'); nxt(pg, 7)
    # 8
    for _ in range(6):
        pg.click('#ai'); time.sleep(0.25)
    nxt(pg, 8)
    # 9
    click_until_ok(pg, '#ans button'); nxt(pg, 9)
    # 10
    pg.click('#mLow'); pg.click('#mHigh'); time.sleep(0.3)
    lo = float(re.match(r'(-?[\d.]+)', pg.inner_text('#lo')).group(1)); hi = float(re.match(r'(-?[\d.]+)', pg.inner_text('#hi')).group(1))
    pg.fill('#ans', f'{hi - lo:.3f}'); pg.dispatch_event('#ans', 'input'); nxt(pg, 10)
    # 11
    pg.click('#or button[data-v="up"]'); pg.check('#pg'); pg.click('#load'); nxt(pg, 11)
    # 12
    pg.click('#pa button[data-v="snake"]'); slider(pg, '#sp', 20); nxt(pg, 12)
    # 13
    pg.click('#sw'); pg.click('#hw'); pg.click('#md button[data-v="hw"]'); nxt(pg, 13)
    # 14
    pg.click('#go'); nxt(pg, 14, timeout=120)
    # 15
    pg.click('#fit'); pg.click('#zn'); pg.click('#ans button[data-v="mask"]'); nxt(pg, 15)
    # 16
    slider(pg, '#t', 0.045); pg.click('#apply'); nxt(pg, 16, timeout=120)
    # 17：像学生一样先测高再判断
    for t in pg.query_selector_all('.tile'):
        t.query_selector('.hgt').click()
        h = float(re.search(r'(-?[+\d.]+)', t.query_selector('.h').inner_text().replace('+', '')).group(1))
        t.query_selector('.fake' if h > 1.5 else '.real').click()
    nxt(pg, 17)
    # 18
    slider(pg, '#lr', 0.8); slider(pg, '#l2', 0.01); pg.click('#train'); nxt(pg, 18)
    # 19
    fn = pg.inner_text('#fn').split('\n')[0]
    if int(fn) > 0:
        pg.click('#fn'); time.sleep(0.5)
        row = pg.query_selector('#detail table.list tr').inner_text()
        zone = row.split('区')[0].strip()
        cls = 'chip' if '崩边' in row else 'scratch' if '划痕' in row else 'dig'
        pg.click(f'#cls button[data-v="{cls}"]'); pg.click(f'#zn button[data-v="{zone}"]')
    else:
        pg.click('#fp'); time.sleep(0.5)
    nxt(pg, 19)
    # 20：扫一遍阈值，选复核率 ≤30% 中代价最低处
    best = None
    for k in range(0, 57):  # τ 从 −1.6 到 1.2
        tau = round(-1.6 + k * 0.05, 2); slider(pg, '#tau', tau)
        txt = pg.inner_text('#mk')
        rr = float(re.search(r'（([\d.]+)%）', txt).group(1)); cost = int(re.search(r'总代价\s*(\d+)', txt).group(1))
        if rr <= 30 and (best is None or cost < best[1]): best = (tau, cost)
    slider(pg, '#tau', best[0]); nxt(pg, 20)
    # 21
    for card in pg.query_selector_all('#q .card'):
        probs = [int(x) for x in re.findall(r'(\d+)%', card.inner_text())]
        card.query_selector(f'.seg button[data-v="{"ng" if any(p >= 50 for p in probs) else "ok"}"]').click()
        card.query_selector('input').fill('按分区规范逐条核对尺寸')
    if pg.query_selector('#sig'): pg.fill('#sig', 'E2E 复核员'); pg.dispatch_event('#sig', 'input')
    nxt(pg, 21)
    # 22
    pg.wait_for_selector('#ind button', timeout=120000)
    pg.click('#ind button'); nxt(pg, 22, timeout=120)
    # 23
    txt = pg.inner_text('#view2d')
    bright = int(re.search(r'参考面亮度（出厂 = 100%）\s*(\d+)%', txt).group(1))
    cause = 'aging' if bright < 90 else 'lens' if '0.31' in txt else 'batch'
    pg.click(f'#cause button[data-v="{cause}"]')
    pg.click(f'#rm button[data-v="{ {"aging": "rezero", "lens": "clean", "batch": "retrain"}[cause] }"]'); pg.click('#apply'); nxt(pg, 23, timeout=180)
    # 24
    pg.click('#go'); pg.click('#ans button[data-v="lower"]'); nxt(pg, 24, timeout=300)
    # 25
    txt = pg.inner_text('#view2d')
    vals = [float(x) for x in re.findall(r'([\d.]+)%', txt)]
    ok = vals[0] >= 99 and vals[1] >= 90 and vals[2] <= 30
    pg.click(f'#vd button[data-v="{"pass" if ok else "fail"}"]'); pg.fill('#rs', '三项指标逐项对照后作出判定'); pg.dispatch_event('#rs', 'input'); nxt(pg, 25)
    # 26
    pg.click('#gen'); pg.fill('#rf', '如果重来，我会在标定阶段多测两端的点，并在弃权阈值上更保守一些，以压低漏检风险。'); pg.dispatch_event('#rf', 'input')
    pg.click('#sub'); time.sleep(1.5)
    print('提交反馈：', pg.inner_text('#fb'))
    if SHOT: pg.screenshot(path=f'{SHOT}/e2e-26.png', full_page=True)
    pg.click('#btnNext'); time.sleep(0.5)
    score = pg.inner_text('#score')
    per = pg.evaluate("JSON.stringify(window.__vlab.state.rec.s24 ? {s20: window.__vlab.state.rec.s20, s24: window.__vlab.state.rec.s24, s22: window.__vlab.state.rec.s22.drift, s17: window.__vlab.state.rec.s17.acc, s18: window.__vlab.state.rec.s18.valAcc, s8: window.__vlab.state.rec.s8.meanUnc, s10: window.__vlab.state.rec.s10.errUm} : {})")
    print('总分：', score, '用时 %.0fs' % (time.time() - T))
    print('关键数据：', per)
    print('错误：', errs or '无')
    b.close()
    sys.exit(1 if errs else 0)
