"""可复算的合成对照实验。不连接教学数据库。"""
import csv
from html import escape
from pathlib import Path
from random import Random

from packages.evaluation.agreement import summarize
from packages.evaluation.rules import RUBRIC
from .compare_icc import fixtures, reference_values

OUT = Path(__file__).resolve().parents[3]/"docs/ai-edu-03/output/agreement"
SEED = 703


def scenarios():
    rng = Random(SEED)
    weights = [d[1] for d in RUBRIC]
    assert weights == [15,20,20,25,20]
    scores = [[], [], []]
    details = []
    for work in range(1,31):
        a = [rng.randint(1,4) for _ in weights]
        near = a.copy()
        j = rng.randrange(5)
        near[j] += rng.choice([0,1])
        for case, b in enumerate([near, [x+1 for x in a], [6-x for x in a]]):
            x,y = [sum(m*w for m,w in zip(row,weights)) for row in (a,b)]
            scores[case].append([x,y])
            details.append([case+1,work,*a,*b,x/100,y/100,abs(x-y)/100,int(abs(x-y)>50)])
    return scores, details


def save_csv(name, headers, rows):
    with (OUT/name).open("w",encoding="utf-8-sig",newline="") as f:
        writer = csv.writer(f)
        writer.writerow(headers)
        writer.writerows(rows)


def plot(matrix):
    grid = "".join(f'<path d="M{35+i*48} 14v192 M35 {206-i*48}h192" stroke="#d5e2e5"/>'
                   f'<text x="{35+i*48}" y="224">{i+1}</text><text x="19" y="{210-i*48}">{i+1}</text>'
                   for i in range(5))
    points = "".join(f'<circle cx="{35+(x-100)*.48}" cy="{206-(y-100)*.48}" r="4" '
                     f'fill="{"#bd542e" if abs(x-y)>50 else "#007567"}" opacity=".72">'
                     f'<title>作品 {i} · A {x/100:.2f} · B {y/100:.2f}</title></circle>'
                     for i,(x,y) in enumerate(matrix,1))
    return f'<svg viewBox="0 0 248 238" role="img" aria-label="两位评审的成对分数">{grid}<path d="M35 206L227 14" stroke="#607987" stroke-dasharray="4 4"/>{points}</svg>'


def main():
    extra, details = scenarios()
    ref = reference_values(extra)
    names = ["基准一","基准二","反向基准","完全相同","单维小幅分歧","整体高一分","逐维反向"]
    notes = ["B 随机选一个维度保持或提高一级。","B 每个维度都比 A 高一级，排序不变。",
             "B 的每个维度取 6 减去 A 的对应分数。"]
    rows, cards = [], []
    for i,(name,matrix,reference) in enumerate(zip(names,fixtures+extra,ref["values"],strict=True)):
        stats = summarize({k:dict(A=a,B=b) for k,(a,b) in enumerate(matrix)})
        icc = stats["icc"]
        error = abs(icc-reference)
        if not error <= .001:
            raise ValueError(f"{name} 复算超差")
        rows.append([name,len(matrix),icc,reference,error,stats["mean_gap"],stats["max_gap"],stats["above"]])
        if i>=4:
            cards.append(f"""<section><small>合成情景 0{i-3}</small><h2>{name}</h2><p>{notes[i-4]}</p>
            {plot(matrix)}<strong>ICC {icc:.4f}</strong>
            <p>平均绝对分差 {stats['mean_gap']:.3f} 分<br>超过 0.50 分的作品 {stats['above']} / 30</p></section>""")
    OUT.mkdir(parents=True,exist_ok=True)
    save_csv("pairs.csv",["合成情景","作品编号",*[f"{r}维度{j}" for r in "AB" for j in range(1,6)],
                         "A加权分","B加权分","绝对分差","超过0.50分"],details)
    save_csv("checks.csv",["合成情景","作品数","Python ICC","R ICC","绝对误差","平均绝对分差","最大分差","超阈值数"],rows)
    max_error = max(r[4] for r in rows)
    table = "".join(f"<tr><td>{n}</td><td>{size}</td><td>{v:.8f}</td><td>{r:.8f}</td><td>{err:.3g}</td></tr>"
                    for n,size,v,r,err,*_ in rows)
    html = f"""<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>初评一致性复算 · 合成数据</title>
    <style>
    body{{margin:0;background:#f1f6f6;color:#183442;font:16px/1.65 "Microsoft YaHei",sans-serif}}
    main{{max-width:1100px;margin:auto;padding:4vw}}h1,h2,p{{margin:.4em 0}}p{{color:#445f6b}}
    small,a,strong{{color:#006b5f;font-weight:650}}strong{{font-size:22px}}
    article{{display:grid;grid-template-columns:repeat(3,1fr);gap:15px;margin:22px 0}}
    section,aside{{padding:22px;border:1px solid #d4e2e4;border-radius:14px;background:white;break-inside:avoid}}
    section p{{font-size:14px;min-height:3.3em}}svg{{display:block;width:100%;max-width:280px;margin:auto;font-size:11px;text-anchor:middle;fill:#466276}}
    aside{{overflow:auto;margin:22px 0}}table{{width:100%;text-align:right;white-space:nowrap;border-collapse:collapse;font-variant-numeric:tabular-nums}}
    th,td{{border-bottom:1px solid #e2ecee;padding:8px}}td:first-child,th:first-child{{text-align:left}}
    @media screen and (max-width:800px){{article{{grid-template-columns:1fr}}}}
    @media print{{body{{font-size:12px}}main{{padding:0}}section,aside{{padding:10px}}svg{{max-width:170px}}}}
    </style><main><small>AI_EDU-03　 /　算法验证　 /　全部为合成数据</small>
    <h1>两位评审的分数有多接近？</h1>
    <p>同一组 30 件虚构作品，在三种评分规则下重复计算。横轴为 A，纵轴为 B，虚线表示两人同分。橙色点表示绝对分差超过 0.50 分。重合点可叠加。</p>
    <article>{''.join(cards)}</article>
    <h2>排序相同，也可能存在稳定分差</h2>
    <p>第二组中，B 始终给出更高的分数。虽然两人的作品排序相同，全部 30 件都超过追加评审阈值。第三组保留负估计，便于识别反向评分。三组使用同一批作品，不能算作 90 件独立作品。</p>
    <aside><h2>Python 与 R 复算　7 / 7 通过</h2>
    <p>最大绝对误差 {max_error:.3g}，验收上限 0.001。四组固定基准加三组合成情景。</p>
    <table><thead><tr><th>数据组</th><th>作品数</th><th>Python</th><th>R</th><th>绝对误差</th></tr></thead>
    <tbody>{table}</tbody></table><small>{escape(ref['version'])}</small></aside>
    <h2>复算条件与限制</h2>
    <p>采用双向、单次评分、绝对一致性 ICC(A,1)。Python 按均方公式计算，R 通过双因素方差分析复算。随机种子 {SEED}，A 的五维分值从 1 至 4 抽取，为整体提高一级预留空间。权重依次为 15%、20%、20%、25%、20%。超阈值按百分之一分整数判断。</p>
    <p>完全拟合样例会触发 R 的 F 检验警告。本次只比较系数，不使用 F 检验。这里只检验程序计算及其对构造分歧的响应。不能据此推断真实评审可靠性、课堂效果或学生成长，也不能替代真实班级试用。</p>
    <a href="pairs.csv">五维评分明细 CSV</a>　·　<a href="checks.csv">复算汇总 CSV</a></main></html>"""
    (OUT/"index.html").write_text(html,encoding="utf8")
    print(ref["version"], "max error", max_error)
    for row in rows:
        print(row)


if __name__ == "__main__":
    main()
