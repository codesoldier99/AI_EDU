# T-PY-04-01 停车场类

知识点：PY-04-01

实现类 `ParkingLot`：

- `ParkingLot(capacity)`：`capacity` 为正整数，否则抛 `ValueError`；
- `enter(plate)`：车辆入场；已满或该车已在场内时返回 `False`，否则返回 `True`；
- `leave(plate)`：车辆离场；不在场内返回 `False`，否则返回 `True`；
- `available()`：返回剩余车位数；
- 不同的停车场对象之间**互不影响**。
