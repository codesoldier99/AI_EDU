"""在仓库根目录执行 python -m apps.evaluation.tests.compare_icc。仅使用虚构分数。"""
import json
from pathlib import Path
import subprocess

from packages.evaluation.agreement import icc_absolute

fixtures = [
    [[100,200],[200,200],[300,400],[500,400]],
    [[150,135],[275,250],[365,345],[480,425],[390,390]],
    [[100,500],[200,400],[300,300],[400,200],[500,100]],
    [[200,200],[300,300],[400,400]],
]

def reference_values(extra=()):
    root = Path(__file__).resolve().parent
    r = (root / "icc_check.R").read_text("utf8")
    if extra:
        matrices = ",".join("matrix(c(" + ",".join(str(v) for pair in rows for v in pair)
                            + "), ncol=2, byrow=TRUE)/100" for rows in extra)
        r = r.split("print(vapply")[0] + "fixtures <- c(fixtures, list(" + matrices + "))\nvapply(fixtures, icc_a1, numeric(1))"
    script = """
    const {WebR} = require("webr")
    const baseUrl = "./node_modules/webr/dist/"
    const engine = new WebR({baseUrl})
    async function run(){
        await engine.init()
        try {
            const version = await engine.evalRString("R.version.string")
            const values = await engine.evalR(%s)
            console.log(JSON.stringify({version,values:await values.toArray()}))
        } finally {engine.close()}
    }
    run().catch(e=>{console.error(String(e));process.exitCode=1})
    """ % json.dumps(r.replace("print(vapply(fixtures, icc_a1, numeric(1)), digits = 16)",
                                "vapply(fixtures, icc_a1, numeric(1))"))
    result = subprocess.check_output(["node", "--import", (root/"windows-paths.mjs").as_uri(), "-e", script], cwd=root.parent/"var"/"verification",
                                     encoding="utf8", timeout=60)
    data = json.loads(result.strip().splitlines()[-1])
    return data


if __name__ == "__main__":
    data = reference_values()
    print(data["version"])
    comparisons = []
    for matrix, reference in zip(fixtures, data["values"], strict=True):
        actual = icc_absolute(matrix)
        error = abs(actual-reference)
        comparisons.append(error)
        print("Python %.12f   R %.12f   difference %.3g" % (actual, reference, error))
    assert max(comparisons) <= 0.001
