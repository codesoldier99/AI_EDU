.PHONY: dev test e2e
dev:            ## 本地运行（http://localhost:8910，?demo=1 为教师演示模式）
	python3 server/app.py --config config.json
test:           ## 计算内核 + 后端单测
	node tests/core.test.mjs && python3 -m unittest tests/test_server.py
e2e:            ## 端到端：像学生一样走完 26 步（需 playwright）
	python3 tests/e2e.py http://localhost:8910
