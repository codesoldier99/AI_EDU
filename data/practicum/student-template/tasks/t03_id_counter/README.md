# T-PY-01-05 用闭包实现编号器

知识点：PY-01-05

实现 `make_counter(start=0, step=1)`，**不使用类和全局变量**，返回一个二元组 `(next_id, peek)`：

- `next_id()` 返回当前编号，然后编号增加 `step`；
- `peek()` 返回下一次 `next_id()` 将返回的编号，但不改变它；
- 两次调用 `make_counter` 得到的编号器互不影响。
