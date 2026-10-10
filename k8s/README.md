# 部署到 zjs Kubernetes 集群 · 运行手册

目标：把院长实验班 AI 教学系统从 DMIt（单机 systemd）迁到 `zjs-config` 交付的 K8s 集群，
并把 DMIt 上的真实生产数据（报名、学生、事件流……）搬过来。

**当前卡点：执行部署的机器（本机，192.168.102.128）到不了 `10.10.120.0/24`**
（K8s API `10.10.120.210:6443`、Harbor `10.10.120.202`），`ping`/`curl` 全部超时，
是网络层不通，不是代理配置问题——本机路由表里根本没有到那个网段的条目。
本机也还没装 `kubectl`、`docker`。这两件事解决之前，下面的步骤跑不起来。

## 一、要请网络管理员做的事

> 发给管理员的原话，可以直接抄给他：

> 我们要从 `192.168.102.128` 这台机器访问一个内网 Kubernetes 集群，
> 需要打通到 `10.10.120.0/24` 网段的路由（或提供能到达该网段的 VPN 客户端配置），
> 具体到两个地址：`10.10.120.210:6443`（K8s API）、`10.10.120.202:443`（Harbor 镜像仓库）。
> 麻烦确认怎么接入，是走 VPN 还是直接开路由。

## 二、本机需要装的东西（管理员开完路由后，我们自己做）

```bash
# kubectl（版本对齐集群，不确定就先装 stable）
curl -LO "https://dl.k8s.io/release/$(curl -L -s https://dl.k8s.io/release/stable.txt)/bin/linux/amd64/kubectl"
sudo install -o root -g root -m 0755 kubectl /usr/local/bin/kubectl

# docker（需要 sudo，本机当前没有免密 sudo，需要你在场输入一次密码）
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"   # 加完组要重新登录 shell 才生效

# harbor.cluster.local 解析（zjs-config/zjs/使用说明.md 第 3 节）
echo "10.10.120.202 harbor.cluster.local" | sudo tee -a /etc/hosts
```

## 三、验证连通性（网络通了先跑这几步，别直接建资源）

```bash
export KUBECONFIG="$PWD/zjs-config/zjs/kubeconfig.yaml"
kubectl get pods                      # 应该能看到 zjs 命名空间下的空列表，不报错
kubectl auth can-i create deployments # 期望 yes
kubectl auth can-i list nodes         # 期望 no —— 这才对，权限说明书就是这么写的

sudo mkdir -p /etc/docker/certs.d/harbor.cluster.local
sudo cp zjs-config/zjs/harbor-ca.crt /etc/docker/certs.d/harbor.cluster.local/ca.crt
sudo systemctl restart docker
jq -r '.secret' zjs-config/zjs/harbor-credentials.json | \
  docker login harbor.cluster.local \
  --username "$(jq -r '.name' zjs-config/zjs/harbor-credentials.json)" \
  --password-stdin
```

## 四、构建镜像并推送

```bash
cd /home/zjs/projects/AI_EDU
docker build -t harbor.cluster.local/zjs/aiedu:v1 .
docker push harbor.cluster.local/zjs/aiedu:v1
```

## 五、建 LLM 密钥 Secret（不进 git，不进镜像）

```bash
kubectl -n zjs create secret generic aiedu-llm \
  --from-literal=api-key='<config.yaml 里那个 sk-... 的 DeepSeek key>'
```

## 六、部署

```bash
kubectl apply -f k8s/pvc.yaml
kubectl apply -f k8s/deployment.yaml   # 部署前把里面 AIEDU_PUBLIC_BASE_URL 的
                                        # <改成节点IP> 换成实际能访问到的节点地址
kubectl apply -f k8s/service.yaml
kubectl -n zjs rollout status deployment/aiedu
kubectl -n zjs get pods,svc
```

`aiedu` 用 `replicas: 1`（**不能调大**——sqlite 是单文件单写者，多副本会写坏数据库，
见 `deployment.yaml` 里的注释；真要扩容先把 `db_url` 换成 Postgres）。

## 七、把 DMIt 的真实数据搬过来

先按上面把服务跑通（此时是空库，能看见页面但没有数据），确认没问题后：

```bash
./k8s/migrate_data.sh
```

这个脚本做的事：缩容到 0 副本 → 在 DMIt 上做一次 `sqlite3 .backup`（一致性快照，
不是直接 scp 正在写的文件）→ 拷进持久卷 → 恢复副本 → 打印迁移后的行数，
供你跟 DMIt 上的数字核对。**核对完全一致之前不要下线 DMIt**，两边并存一段时间。

## 八、严格测试清单（每一步都要跑，不是跑通就算）

**部署前（本机，不需要集群）：**

```bash
make check                    # 架构铁律静态检查（AST + 触发器）
make test                     # 全量用例（含 test_layering / test_signup / test_qrcode 等）
```

两者必须全绿——这是打进镜像前的底线，不是"大概率没问题"。

**部署后（对着集群里的真实服务）：**

```bash
NODE_IP=<任一节点 IP>
curl -sf http://$NODE_IP:30890/                     # 首页可达，readinessProbe 走的也是这条
curl -sf http://$NODE_IP:30890/api/signup/stats      # 公开统计接口
curl -sf "http://$NODE_IP:30890/api/signup?token=teacher:T001"   # 教师令牌能看到名单

# 数据一致性：新环境查出来的计数必须和 migrate_data.sh 最后打印的一致，
# 也必须和 DMIt 上（迁移前）用同样语句查出来的一致
kubectl -n zjs exec deployment/aiedu -- python3 -c \
  "from packages.core.db import get_db; db=get_db(); \
   print('signup', db.scalar('select count(*) from signup')); \
   print('student', db.scalar('select count(*) from student'))"

# 重启后数据还在——证明落在持久卷上而不是容器可写层
kubectl -n zjs delete pod -l app=aiedu
kubectl -n zjs rollout status deployment/aiedu
curl -sf http://$NODE_IP:30890/api/signup/stats      # total 应该跟重启前一样

# make replay 的事件流重算一致性，在 Pod 里对生产数据也跑一遍
kubectl -n zjs exec deployment/aiedu -- python3 -c \
  "import sys; sys.argv=['x']; exec(open('scripts/replay.py').read())" 2>&1 | tail -20
```

**只有以上全部通过，才把二维码 / 汇报材料里的地址从 DMIt 切到这个新地址。**
之前发给老师的报名二维码指向的是 `64.186.235.32`——不改二维码，扫的人还是进旧服务器，
这条切换必须显式做（改 `AIEDU_PUBLIC_BASE_URL` 后重新 `make deck F=qr` 出图），不会自动生效。
