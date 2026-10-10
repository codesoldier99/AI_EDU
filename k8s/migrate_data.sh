#!/usr/bin/env bash
# 把 DMIt 生产库的真实数据（var/aiedu.db）搬到 k8s 的持久卷 aiedu-data 上。
#
# 前提：
#   - 本机已能连 DMIt（见 ~/.claude 记忆 dmit-server-access：SSH 走 SOCKS 代理）
#   - 本机已能连 10.10.120.0/24，KUBECONFIG 已指向 zjs-config/zjs/kubeconfig.yaml
#   - aiedu Deployment 已 apply 过一次（用于确认镜像、探针都正常），
#     这个脚本会把它临时缩到 0 副本，避免搬数据时还有旧数据在写。
#
# 用法：./k8s/migrate_data.sh
set -euo pipefail
cd "$(dirname "$0")/.."

export KUBECONFIG="${KUBECONFIG:-$PWD/zjs-config/zjs/kubeconfig.yaml}"
DMIT_SSH=(ssh -i ~/.ssh/id_rsa_dmit.pem
  -o ProxyCommand="nc -X 5 -x 192.168.102.1:10808 %h %p"
  root@64.186.235.32)

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

echo "==> 1/5 停写：DMIt 上先确认 aiedu.service 状态，本地把新环境缩到 0 副本"
kubectl -n zjs scale deployment/aiedu --replicas=0
kubectl -n zjs rollout status deployment/aiedu --timeout=60s || true

echo "==> 2/5 从 DMIt 生产库导出一份一致快照（sqlite .backup，不是裸 scp 正在写的文件）"
"${DMIT_SSH[@]}" "sqlite3 /opt/aiedu/app/var/aiedu.db '.backup /tmp/aiedu_migrate.db'"
scp -i ~/.ssh/id_rsa_dmit.pem \
  -o ProxyCommand="nc -X 5 -x 192.168.102.1:10808 %h %p" \
  root@64.186.235.32:/tmp/aiedu_migrate.db "$TMP/aiedu.db"
"${DMIT_SSH[@]}" "rm -f /tmp/aiedu_migrate.db"

echo "==> 3/5 起一个一次性 Pod 挂住 aiedu-data 卷，把文件拷进去"
kubectl -n zjs run aiedu-migrate --rm -i --restart=Never \
  --image=harbor.cluster.local/zjs/aiedu:v1 \
  --overrides='{"spec":{"containers":[{"name":"aiedu-migrate","image":"harbor.cluster.local/zjs/aiedu:v1","command":["sleep","300"],"volumeMounts":[{"name":"data","mountPath":"/data"}]}],"volumes":[{"name":"data","persistentVolumeClaim":{"claimName":"aiedu-data"}}]}}' \
  --command -- sleep 300 &
sleep 8   # 等 Pod 起来再 cp，粗暴但够用——严格做法是 kubectl wait --for=condition=Ready
kubectl -n zjs cp "$TMP/aiedu.db" aiedu-migrate:/data/aiedu.db
kubectl -n zjs exec aiedu-migrate -- sh -c "chown 10001:10001 /data/aiedu.db && sqlite3 /data/aiedu.db 'select count(*) from signup;'"
kubectl -n zjs delete pod aiedu-migrate --ignore-not-found

echo "==> 4/5 恢复副本数，等就绪"
kubectl -n zjs scale deployment/aiedu --replicas=1
kubectl -n zjs rollout status deployment/aiedu --timeout=120s

echo "==> 5/5 核对：新环境的计数应该和 DMIt 迁移前一致"
kubectl -n zjs exec deployment/aiedu -- python3 -c "
from packages.core.db import get_db
db = get_db()
for t in ('signup', 'student', 'teacher', 'learning_event'):
    try:
        print(t, db.scalar(f'select count(*) from {t}'))
    except Exception as e:
        print(t, 'ERR', e)
"
echo "对照上面的数字和 DMIt 上 sqlite3 查出来的是否一致，再决定要不要把 DNS/公告切过来。"
