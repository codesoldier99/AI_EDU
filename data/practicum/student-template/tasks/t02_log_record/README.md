# T-PY-01-04 日志记录构造函数

知识点：PY-01-04

实现 `make_record(level, msg, *, tags=None, **fields)`：

- `level` 只能是 `debug/info/warn/error`（大小写不敏感），否则抛 `ValueError`；返回值里统一为大写。
- `tags` 只能按关键字传入；不传时为空列表。**每次调用返回的 tags 必须是独立的列表**，修改一次的结果不能影响下一次。
- 其余关键字参数原样并入返回字典。
- 返回 `{"level": ..., "msg": ..., "tags": [...], **fields}`。
