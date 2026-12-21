#!/usr/bin/env bash
# 专周命令的服务器包装：以 aiedu 身份、带上 app.env 与 gitee.env 运行 scripts/practicum.py。
#
#   sudo /opt/aiedu/app/deploy/practicum.sh status
#   sudo /opt/aiedu/app/deploy/practicum.sh assign 1
#   sudo /opt/aiedu/app/deploy/practicum.sh exam publish PY-WEEK-PRE   （第一个参数为 exam 时转给 scripts/exam.py）
#
# /opt/aiedu/gitee.env（权限 600，不入 git）：
#   GITEE_USER=你的Gitee用户名
#   GITEE_TOKEN=Gitee私人令牌
set -euo pipefail
APP=/opt/aiedu/app
exec sudo -u aiedu -H bash -c '
  set -a
  [ -f /opt/aiedu/app.env ] && . /opt/aiedu/app.env
  [ -f /opt/aiedu/gitee.env ] && . /opt/aiedu/gitee.env
  set +a
  cd '"$APP"'
  if [ "${1:-}" = "exam" ]; then shift; exec python3.11 scripts/exam.py "$@"; fi
  exec python3.11 scripts/practicum.py "$@"
' _ "$@"
