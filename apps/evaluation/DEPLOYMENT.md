# AI_EDU-03 项目制学习评价模块部署

交接版本为 **0.7-rc2**。容器会从仓库源码构建 Web 工作台，应用启动时会将评价库迁移至 `0004_personal_feedback`。以下命令均从 AI_EDU 仓库根目录执行，需要 Docker 和 Compose。

## 独立演示

适合先查看学生交付、匿名双评、导师验收、个人成绩和模拟回传。容器使用独立的 PostgreSQL、MinIO 和虚构账号。将两个不同的随机密码配置为环境变量 `EV_DB_PASSWORD` 和 `EV_OBJECT_PASSWORD`，或写入服务器本地的 `apps/evaluation/.env.demo`。数据库密码使用适合直接放入连接串的值，如随机生成的长字母数字串。

```bash
docker compose --env-file apps/evaluation/.env.demo -f apps/evaluation/compose.yaml config --quiet
docker compose --env-file apps/evaluation/.env.demo -f apps/evaluation/compose.yaml up -d --build
docker compose --env-file apps/evaluation/.env.demo -f apps/evaluation/compose.yaml ps
```

如果通过环境变量提供密码，省略命令中的 `--env-file apps/evaluation/.env.demo`。在服务器上访问 [演示工作台](http://127.0.0.1:8916/evaluation/) 和 [就绪检查](http://127.0.0.1:8916/api/evaluation/ready)。远程查看可使用经授权的 SSH 本地端口转发，将本机 8916 转发至服务器的 `127.0.0.1:8916`。演示账号可切换，请保留回环端口绑定。

## 校内测试部署

1. 准备独立 PostgreSQL 评价库、已建且启用 TLS 的 MinIO 桶、学校身份网关以及测试项目和授权。用 [配置示例](campus.env.example) 创建本地 `apps/evaluation/.env.campus`。
2. 在 `apps/evaluation/secrets/` 生成 `database_url`、`issuer_public.pem`、`object_user`、`object_password`，并核对容器 UID 10001 能读取挂载的文件。数据库连接串使用 `postgresql+psycopg://`。
3. 若需要来源任务、名单与回传预检，在 `.env.campus` 设置 `EV_PLATFORM_SNAPSHOT`，指向已生成的一致 SQLite 快照。配置 `apps/evaluation/secrets/student-map.json`，并在下面每条 Compose 命令中添加 `-f apps/evaluation/compose.roster.yaml`。

```bash
docker compose --env-file apps/evaluation/.env.campus -f apps/evaluation/compose.campus.yaml config --quiet
docker compose --env-file apps/evaluation/.env.campus -f apps/evaluation/compose.campus.yaml up -d --build
docker compose --env-file apps/evaluation/.env.campus -f apps/evaluation/compose.campus.yaml ps
```

校内模式绑定服务器 `127.0.0.1:8918`。网关在受控站点上保留并转发 `/evaluation/` 和 `/api/evaluation/`，验证用户登录后注入受信任的 Bearer 身份。校内项目和授权由平台侧准备。先在测试账号中核对管理员「统计与审计 → 核对试用条件」，再逐项记录 [校内验收用例](../../docs/ai-edu-03/output/release/campus-acceptance.csv)。

真实成绩回传由平台侧的 `python -m apps.evaluation.platform_sync` 独立执行。工具先预检，经对接方确认批次后再提交。接收端需要有主平台 SQLite 的信号去重索引、可核对的学生映射和平台项目成员关系。

[本机验证记录](../../docs/ai-edu-03/output/release/rc2/local-verification.txt) · [正式 API](../../docs/ai-edu-03/output/release/rc2/campus.openapi.json) · [演示 API](../../docs/ai-edu-03/output/release/rc2/demo.openapi.json)
