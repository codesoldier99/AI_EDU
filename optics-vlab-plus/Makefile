.PHONY: dev test e2e
dev:            ## 本地运行（http://localhost:8911：首页 / ，实验 /lab.html ，应用案例 /cases.html）
	python3 server/app.py --config config.json --port 8911
test:           ## 计算内核 + 应用案例内核 + 双语词典 + 后端单测
	node tests/core.test.mjs && node tests/cases.test.mjs && node tests/i18n.test.mjs && python3 -m unittest tests/test_server.py
i18n:           ## 新增界面文字后：重抽键、合并译文、列出缺译（译文写进 tools/i18n-en.json）
	node tools/i18n-extract.mjs > tools/i18n-keys.json && node tools/i18n-build.mjs
e2e:            ## 端到端：像学生一样走完 26 步（需 playwright）
	python3 tests/e2e.py http://localhost:8911
