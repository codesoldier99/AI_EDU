"""只检查回环地址上的评价服务，不登录、不发送凭据、不跟随重定向。"""
import argparse
from http.client import HTTPConnection, HTTPException
import json
import re


def fetch(port,path):
    conn = HTTPConnection("127.0.0.1",port,timeout=5)
    try:
        conn.request("GET",path)
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError(f"{path} HTTP {response.status}")
        data = response.read()
        if not data:
            raise ValueError(f"{path} 返回内容为空")
        return data,response.getheader("Content-Type","").split(";")[0]
    finally:
        conn.close()


def check(port, demo):
    if json.loads(fetch(port,"/api/evaluation/ready")[0]).get("ready") is not True:
        raise ValueError("数据库或附件存储未就绪")
    mode = json.loads(fetch(port,"/api/evaluation/mode")[0]).get("data")
    if (mode.get("demo") is not demo or not isinstance(mode.get("choices"),list)
            or bool(mode["choices"]) != demo):
        raise ValueError("实际登录模式与预期不符")
    page, mime = fetch(port,"/evaluation/")
    assets = set(re.findall(r'(?:src|href)="(/evaluation/assets/[\w.-]+\.(?:js|css))"',page.decode()))
    if mime != "text/html" or {p.rsplit(".",1)[-1] for p in assets} != {"css","js"}:
        raise ValueError("前端入口或资源清单不完整")
    for path in assets:
        _, mime = fetch(port,path)
        allowed = ("text/css",) if path.endswith(".css") else ("text/javascript","application/javascript")
        if mime not in allowed:
            raise ValueError("静态资源类型错误")
    return dict(ready=True,port=port,version=mode.get("version"),demo=demo,assets=len(assets))


if __name__=="__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("mode",choices=["demo","campus"])
    cli.add_argument("--port",type=int)
    args = cli.parse_args()
    demo = args.mode=="demo"
    port = args.port if args.port is not None else (8917 if demo else 8918)
    if not 1 <= port <= 65535:
        cli.error("端口号无效")
    try:
        print(json.dumps(check(port,demo)))
    except (OSError,ValueError,HTTPException,AttributeError) as exc:
        cli.exit(1,f"检查失败：{exc}\n")
