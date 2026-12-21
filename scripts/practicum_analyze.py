"""专周研究的分析脚本（离线运行，依赖 pandas / numpy / scipy；服务器上不需要）。

输入：python3 scripts/practicum.py export 导出的数据包。输出：论文第 VI 节的表 III–V 与 RQ4。
规则与参数在后测前冻结（data/practicum/py-week-2026w52.yaml），不得按结果调参。

Analysis script for the one-week Python practicum study.

Reads the CSV files described in the data-collection plan (section 4) and
produces every table in Section VI of the manuscript:
  Table III  certification rules vs. AI-free post-test   (RQ1)
  Table IV   rules by hint-dependence tertile             (RQ2)
  Table V    transfer x oral explanation                  (RQ3)
  RQ4        ANCOVA-style class comparison + Hedges' g

Usage:
  python3 analyze.py --data DIR [--out DIR] [--theta 0.75] [--gap-days 2]
                     [--truth both|any] [--form T1|T2] [--boot 2000] [--seed 1]

All rules and parameters are fixed here before the post-test; do not tune them
on outcome data.
"""
import argparse
import json
import os

import numpy as np
import pandas as pd
from scipy import stats

# ---- BKT parameters: system defaults, fixed a priori ----------------------
P_L0, SLIP, GUESS, TRANS = 0.15, 0.10, 0.20, 0.20


def bkt_trace(correct_seq):
    """Return the posterior after each response (including the transition step)."""
    p = P_L0
    out = []
    for c in correct_seq:
        if c:
            post = p * (1 - SLIP) / (p * (1 - SLIP) + (1 - p) * GUESS)
        else:
            post = p * SLIP / (p * SLIP + (1 - p) * (1 - GUESS))
        p = post + (1 - post) * TRANS
        out.append(p)
    return out


def load(data_dir):
    def rd(name, required=True):
        path = os.path.join(data_dir, name)
        if not os.path.exists(path):
            if required:
                raise FileNotFoundError(path)
            return None
        return pd.read_csv(path)

    ev = rd("events.csv")
    ev["ts"] = pd.to_datetime(ev["ts"])
    ev = ev.sort_values(["student_id", "kp_id", "ts", "event_id"])
    return {
        "events": ev,
        "students": rd("students.csv"),
        "pre": rd("pretest.csv"),
        "post": rd("posttest.csv"),
        "oral": rd("oral.csv", required=False),
    }


def certify(ev, theta, gap_days):
    """Compute rules R1-R5 for every (student, kp) seen in the event stream."""
    rows = []
    for (sid, kp), g in ev.groupby(["student_id", "kp_id"], sort=False):
        att = g[g.event_type == "attempt"]
        correct_all = att.correct.fillna(0).astype(int).tolist()
        indep = att[att.hint_level.fillna(0) == 0]
        correct_ind = indep.correct.fillna(0).astype(int).tolist()

        r1 = int(any(correct_all))
        r2 = int(bool(correct_all) and max(bkt_trace(correct_all)) >= 0.95)
        r3 = int(bool(correct_ind) and max(bkt_trace(correct_ind)) >= theta)

        first_ind_ok = indep[indep.correct == 1].ts.min()
        rev = g[(g.event_type == "review") & (g.hint_level.fillna(0) == 0) & (g.correct == 1)]
        retention = 0
        if pd.notna(first_ind_ok) and len(rev):
            gaps = (rev.ts - first_ind_ok).dt.total_seconds() / 86400
            retention = int((gaps >= gap_days).any())

        tr = g[g.event_type == "transfer"]
        transfer = int((tr.correct == 1).any()) if len(tr) else 0
        ai_transfer = int((tr.ai_used.fillna(0) == 1).any()) if len(tr) else 0

        hinted_ok = int(((att.hint_level.fillna(0) > 0) & (att.correct == 1)).sum())
        rows.append({"student_id": sid, "kp_id": kp, "R1": r1, "R2": r2, "R3": r3,
                     "R4": int(r3 and retention), "R5": int(r3 and retention and transfer),
                     "transfer": transfer, "ai_transfer": ai_transfer,
                     "n_correct": int(sum(correct_all)), "n_hinted_correct": hinted_ok})
    return pd.DataFrame(rows)


def truth_table(post, form, mode):
    p = post[post.form == form].copy()
    # 判不了 ≠ 判错：只要有一道题未判定，这个学生-知识点对就不进真值
    undetermined = p[p.correct.isna()][["student_id", "kp_id"]].drop_duplicates()
    p = p.merge(undetermined.assign(_u=1), on=["student_id", "kp_id"], how="left")
    p = p[p._u.isna()]
    agg = p.groupby(["student_id", "kp_id"]).correct.agg(["sum", "count"]).reset_index()
    if mode == "both":
        agg["truth"] = (agg["sum"] == agg["count"]).astype(int)
    else:
        agg["truth"] = (agg["sum"] >= 1).astype(int)
    return agg[["student_id", "kp_id", "truth"]]


def metrics(y_pred, y_true):
    y_pred = np.asarray(y_pred, int)
    y_true = np.asarray(y_true, int)
    tp = int(((y_pred == 1) & (y_true == 1)).sum())
    fp = int(((y_pred == 1) & (y_true == 0)).sum())
    fn = int(((y_pred == 0) & (y_true == 1)).sum())
    tn = int(((y_pred == 0) & (y_true == 0)).sum())
    div = lambda a, b: a / b if b else np.nan
    prec, rec = div(tp, tp + fp), div(tp, tp + fn)
    f1 = div(2 * prec * rec, prec + rec) if not np.isnan(prec) and not np.isnan(rec) else np.nan
    return {"certified": div(tp + fp, len(y_true)), "precision": prec, "recall": rec, "f1": f1,
            "fpr": div(fp, fp + tn), "npv": div(tn, tn + fn), "n_cert": tp + fp}


def cluster_boot(df, fn, n_boot, rng):
    """Bootstrap that resamples students; fn(df) -> dict of floats."""
    students = df.student_id.unique()
    groups = {s: g for s, g in df.groupby("student_id")}
    reps = []
    for _ in range(n_boot):
        pick = rng.choice(students, size=len(students), replace=True)
        reps.append(fn(pd.concat([groups[s] for s in pick], ignore_index=True)))
    reps = pd.DataFrame(reps)
    return reps.quantile(0.025), reps.quantile(0.975)


def fmt(v, lo=None, hi=None):
    if v is None or (isinstance(v, float) and np.isnan(v)):
        return "n/a"
    s = f"{v:.2f}"
    if lo is not None and not np.isnan(lo):
        s += f" [{lo:.2f}, {hi:.2f}]"
    return s


def hedges_g(a, b):
    a, b = np.asarray(a, float), np.asarray(b, float)
    na, nb = len(a), len(b)
    sp = np.sqrt(((na - 1) * a.var(ddof=1) + (nb - 1) * b.var(ddof=1)) / (na + nb - 2))
    d = (a.mean() - b.mean()) / sp
    j = 1 - 3 / (4 * (na + nb) - 9)
    g = d * j
    se = np.sqrt((na + nb) / (na * nb) + g ** 2 / (2 * (na + nb)))
    return g, g - 1.96 * se, g + 1.96 * se


def ancova(df):
    """OLS of post ~ pre + exp (+ entry_score if present). Returns coef, se, p for exp."""
    cols = ["pre", "exp"] + (["entry_score"] if "entry_score" in df and df.entry_score.notna().all() else [])
    X = np.column_stack([np.ones(len(df))] + [df[c].to_numpy(float) for c in cols])
    y = df["post"].to_numpy(float)
    beta, *_ = np.linalg.lstsq(X, y, rcond=None)
    resid = y - X @ beta
    dof = len(y) - X.shape[1]
    sigma2 = resid @ resid / dof
    cov = sigma2 * np.linalg.inv(X.T @ X)
    i = 1 + cols.index("exp")
    se = np.sqrt(cov[i, i])
    t = beta[i] / se
    return beta[i], se, 2 * stats.t.sf(abs(t), dof), cols


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--out", default="results")
    ap.add_argument("--theta", type=float, default=0.75)
    ap.add_argument("--gap-days", type=float, default=2.0)
    ap.add_argument("--truth", choices=["both", "any"], default="both")
    ap.add_argument("--form", default="T1")
    ap.add_argument("--boot", type=int, default=2000)
    ap.add_argument("--seed", type=int, default=1)
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    rng = np.random.default_rng(a.seed)
    d = load(a.data)
    report = {"settings": vars(a)}
    lines = []

    # ---------------- RQ1 ----------------
    cert = certify(d["events"], a.theta, a.gap_days)
    cert95 = certify(d["events"], 0.95, a.gap_days)[["student_id", "kp_id", "R5"]].rename(columns={"R5": "R5_95"})
    truth = truth_table(d["post"], a.form, a.truth)
    df = cert.merge(cert95, on=["student_id", "kp_id"]).merge(truth, on=["student_id", "kp_id"], how="inner")

    if d["oral"] is not None and len(d["oral"]):
        o = d["oral"]
        if "sampled" in o:
            o = o[o.sampled == 1]          # 只用随机抽中的：教师额外加问的不是随机样本
        oral = o.groupby(["student_id", "kp_id"]).score_0_4.mean().reset_index()
        oral["oral_pass"] = (oral.score_0_4 >= 3).astype(int)
        df = df.merge(oral, on=["student_id", "kp_id"], how="left")
    else:
        df["oral_pass"] = np.nan
    df.to_csv(os.path.join(a.out, "pairs.csv"), index=False)

    rules = [("R1 single correct", "R1"), ("R2 conventional BKT (0.95, all responses)", "R2"),
             (f"R3 response layer ({a.theta})", "R3"), ("R4 + retention", "R4"),
             ("R5 + transfer (four-layer)", "R5"), ("R5 with theta = 0.95", "R5_95")]
    keys = ["certified", "precision", "recall", "f1", "fpr", "npv"]
    lines += [f"Base rate of post-test mastery ({a.form}, truth={a.truth}): {df.truth.mean():.2f}",
              f"Student-KP pairs: {len(df)}; students: {df.student_id.nunique()}", "",
              "TABLE III", "| Rule | Certified | Precision | Recall | F1 | FPR | NPV |",
              "| --- | --- | --- | --- | --- | --- | --- |"]
    table3 = {}
    for label, col in rules:
        m = metrics(df[col], df.truth)
        lo, hi = cluster_boot(df, lambda x, c=col: metrics(x[c], x.truth), a.boot, rng)
        table3[col] = {k: [m[k], lo[k], hi[k]] for k in keys}
        lines.append(f"| {label} | " + " | ".join(fmt(m[k], lo[k], hi[k]) for k in keys) + " |")

    def diff(x):
        m5, m2 = metrics(x.R5, x.truth), metrics(x.R2, x.truth)
        return {"d_precision": m5["precision"] - m2["precision"], "d_fpr": m5["fpr"] - m2["fpr"]}
    dd = diff(df)
    lo, hi = cluster_boot(df, diff, a.boot, rng)
    lines += ["", f"R5 - R2 precision: {fmt(dd['d_precision'], lo['d_precision'], hi['d_precision'])}",
              f"R5 - R2 FPR:       {fmt(dd['d_fpr'], lo['d_fpr'], hi['d_fpr'])}"]
    report["table3"] = table3
    report["r5_minus_r2"] = {k: [dd[k], lo[k], hi[k]] for k in dd}

    # ---------------- RQ2 ----------------
    st = df.groupby("student_id")[["n_correct", "n_hinted_correct"]].sum()
    st["hint_dep"] = st.n_hinted_correct / st.n_correct.replace(0, np.nan)
    st["tertile"] = pd.qcut(st.hint_dep.rank(method="first"), 3, labels=["Low", "Middle", "High"])
    df2 = df.merge(st[["hint_dep", "tertile"]], left_on="student_id", right_index=True)
    lines += ["", "TABLE IV", "| Tertile | Students | R2 certified | R2 precision | R5 certified | R5 precision |",
              "| --- | --- | --- | --- | --- | --- |"]
    for t in ["Low", "Middle", "High"]:
        g = df2[df2.tertile == t]
        m2, m5 = metrics(g.R2, g.truth), metrics(g.R5, g.truth)
        lines.append(f"| {t} | {g.student_id.nunique()} | {fmt(m2['certified'])} | {fmt(m2['precision'])} | "
                     f"{fmt(m5['certified'])} | {fmt(m5['precision'])} |")
    fpr_by_student = pd.Series({s: metrics(g.R2, g.truth)["fpr"] for s, g in df2.groupby("student_id")})
    rho, p = stats.spearmanr(st.hint_dep, fpr_by_student.reindex(st.index), nan_policy="omit")
    lines.append(f"Spearman rho (hint dependence vs R2 FPR): {rho:.2f}, p = {p:.3f}")
    report["rq2_spearman"] = [float(rho), float(p)]

    # ---------------- RQ3 ----------------
    aud = df[df.oral_pass.notna()]
    if len(aud):
        lines += ["", f"TABLE V (audited pairs: {len(aud)})",
                  "| | Explained (oral >= 3) | Not explained (oral < 3) |", "| --- | --- | --- |"]
        for tr_v, tr_lab in [(1, "Transfer passed"), (0, "Transfer failed")]:
            cells = []
            for op in (1, 0):
                g = aud[(aud.transfer == tr_v) & (aud.oral_pass == op)]
                fail = 1 - g.truth.mean() if len(g) else np.nan
                cells.append(f"{len(g)}; post-test failure {fmt(fail)}")
            lines.append(f"| {tr_lab} | " + " | ".join(cells) + " |")
        passed = aud[aud.transfer == 1]
        if len(passed):
            a_ = int(((passed.oral_pass == 0) & (passed.truth == 0)).sum())
            b_ = int(((passed.oral_pass == 0) & (passed.truth == 1)).sum())
            c_ = int(((passed.oral_pass == 1) & (passed.truth == 0)).sum())
            d_ = int(((passed.oral_pass == 1) & (passed.truth == 1)).sum())
            _, pf = stats.fisher_exact([[a_, b_], [c_, d_]])
            share = (passed.oral_pass == 0).mean()
            ai_share = passed[passed.oral_pass == 0].ai_transfer.mean() if (passed.oral_pass == 0).any() else np.nan
            lines.append(f"Passing transfer code not explained: {share:.2f} of audited passing pairs "
                         f"(AI used in {fmt(ai_share)} of these); Fisher p = {pf:.3f}")
            r6 = (aud.R5 == 1) & (aud.oral_pass == 1)
            lines.append(f"Precision on audited pairs: R5 {fmt(metrics(aud.R5, aud.truth)['precision'])} "
                         f"-> R6 {fmt(metrics(r6.astype(int), aud.truth)['precision'])}")

    # ---------------- RQ4 ----------------
    pre_tot = d["pre"].groupby("student_id").correct.mean().rename("pre")
    post_f = d["post"][d["post"].form == a.form]
    post_tot = post_f.groupby("student_id").correct.mean().rename("post")
    cls = d["students"].set_index("student_id")
    s = pd.concat([pre_tot, post_tot], axis=1).join(cls).dropna(subset=["pre", "post", "class"])
    s["exp"] = (s["class"] == "exp").astype(int)
    if s.exp.nunique() == 2:
        b, se, pv, cols = ancova(s)
        g, glo, ghi = hedges_g(s[s.exp == 1].post, s[s.exp == 0].post)
        lines += ["", "RQ4 (descriptive; not causal)",
                  f"n exp = {int(s.exp.sum())}, n comparison = {int((1 - s.exp).sum())}",
                  f"Adjusted difference (post ~ {' + '.join(cols)}): {b:.3f} (SE {se:.3f}), p = {pv:.3f}",
                  f"Hedges' g on post-test: {g:.2f} [{glo:.2f}, {ghi:.2f}]"]

    txt = "\n".join(lines)
    with open(os.path.join(a.out, "results.md"), "w", encoding="utf-8") as f:
        f.write(txt + "\n")
    with open(os.path.join(a.out, "results.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2, default=float)
    print(txt)


if __name__ == "__main__":
    main()
