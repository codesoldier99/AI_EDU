# T-PY-03-05 配置文件解析与报错

知识点：PY-03-05

实现异常类 `ConfigError(ValueError)` 与函数 `parse_config(text)`：

- 每行形如 `key=value`；以 `#` 开头的行和空行忽略；键和值两侧的空白去掉；
- 值能转换为整数时转成 `int`，否则保留字符串；
- 某一行没有 `=` 或键为空时，抛出 `ConfigError`，并且异常对象带属性 `lineno`（从 1 开始的行号）；
- 返回字典。
