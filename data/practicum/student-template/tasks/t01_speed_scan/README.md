# T-PY-01-03 路段测速数据扫描

知识点：PY-01-03

实现 `scan_speeds(speeds, limit)`：

- `speeds` 是按时间顺序的车速列表（km/h），`limit` 是限速。
- 统计三类数量：`normal`（不超过限速）、`over`（超过限速但小于限速的 1.2 倍）、`severe`（大于等于限速的 1.2 倍）。
- 传感器故障时会出现负数：**遇到第一个负数就停止扫描**，它和它之后的数据都不计入。
- 返回字典：`{"normal": int, "over": int, "severe": int, "error_at": 第一个负数的下标或 None}`。
