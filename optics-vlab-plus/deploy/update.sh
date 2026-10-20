#!/bin/sh
# 把本机 optics-vlab 更新到服务器：打包 → 上传 → 服务器上跑测试 → 换版 → 重启 → 健康检查；
# 任一步失败自动回滚到上一版。服务器上的 config.json 与 var/（数据库）永不覆盖。
#
# 用法（在 optics-vlab 目录下）：
#   VLAB_SSH='ssh -i ~/.ssh/key.pem -o ProxyCommand="nc -X 5 -x 代理:端口 %h %p" root@服务器' sh deploy/update.sh
set -eu
: "${VLAB_SSH:?请设置 VLAB_SSH，例如 VLAB_SSH='ssh root@服务器'}"
cd "$(dirname "$0")/.."

node tests/core.test.mjs >/dev/null && python3 -m unittest tests/test_server.py 2>/dev/null || { echo "本机测试未通过，停止部署"; exit 1; }

V="$(git rev-parse --short HEAD 2>/dev/null || echo nogit)+$(date +%Y%m%d%H%M)"
git status --porcelain . 2>/dev/null | grep -q . && V="$V-dirty"
echo "$V" > VERSION
tar czf - --exclude=var --exclude=config.json --exclude=__pycache__ --exclude=node_modules . | eval "$VLAB_SSH" "'
set -e
NEW=/opt/optics-vlab.new; OLD=/opt/optics-vlab.prev; CUR=/opt/optics-vlab
rm -rf \$NEW && mkdir -p \$NEW && tar xzf - -C \$NEW
cp -a \$CUR/config.json \$NEW/ && ln -s \$CUR/var \$NEW/var.link
cd \$NEW && node tests/core.test.mjs >/dev/null && python3 -m unittest tests/test_server.py >/dev/null 2>&1 || { echo 服务器上测试未通过，未换版; rm -rf \$NEW; exit 1; }
rm -f \$NEW/var.link
rm -rf \$OLD && mkdir \$OLD && cd \$CUR && find . -mindepth 1 -maxdepth 1 ! -name var ! -name config.json -exec mv {} \$OLD/ \;
cd \$NEW && find . -mindepth 1 -maxdepth 1 ! -name config.json -exec mv {} \$CUR/ \; && rm -rf \$NEW
chown -R root:root \$CUR && chown -R vlab:vlab \$CUR/var && chown root:vlab \$CUR/config.json
systemctl restart optics-vlab && sleep 2
if curl -sf localhost:8910/api/health >/dev/null; then echo 已上线 \$(cat \$CUR/VERSION); else
  echo 健康检查失败，回滚; cd \$CUR && find . -mindepth 1 -maxdepth 1 ! -name var ! -name config.json -exec rm -rf {} + && mv \$OLD/* \$CUR/ && systemctl restart optics-vlab; exit 1; fi
'"
rm -f VERSION
