# 试用 Haiku Assistant 的提醒

不需要懂技术。照着做，把和预期不一样的地方记下来就行。

## 1. 先看看这些话合不合适

| 你说 | bot 的 card |
|---|---|
| remind me to turn off the oven in 10 minutes | **Turn off the oven** · in 10 minutes · 按钮 Create / No thanks |
| remind me my period coming in 5 days | **Period coming** · in 5 days · 按钮 Create / No thanks |
| 每天提醒我喝水 | **喝水** · 1天后 · 之后每1天一次 · 按钮 创建 / 不用了 |

- 点了按钮才会保存。
- 时间都从**你提问的那一刻**算起：“5 天后”就是 5 天后的同一时间。
- 说“早上 8 点提醒我”，它会反问还有多久；固定钟点的提醒请直接在日历里新建。
- 提醒的文字会出现在锁屏上，别人可能看到。想隐蔽一点，可以说 `remind me "check calendar" in 5 days`。

## 2. 准备手机（做一次）

等通知说“可以了”再开始。

1. 用自己的邮箱登录 NextOffy。
2. 打开 iPhone 的**设置 → 通知 → NextOffy → 允许通知**，否则收不到通知。提醒到点时服务器会打电话来，日历的提醒方式要选**来电和通知**（默认就是）。
3. 如果以前装过 Haiku Assistant：在 NextOffy 的**设置 → 机器人**里**卸载**它。这会删除已保存的 Anthropic 密钥，其他聊天和日历不受影响。
4. 从 Bot 商店安装 Haiku Assistant，点**放进机器人球**。
5. 打开它的**服务商设置**，填入 Anthropic 密钥。密钥只填在这里，不要发给任何人，也不要写在聊天里。

## 3. 逐条试

点一下机器人球唤醒它，然后输入：

- [ ] `remind me to turn off the oven in 2 minutes` → 点 **Create** → 锁上手机 → 大约 2 到 3 分钟后手机响起 **NextOffy 日历提醒** 来电，同时收到一条通知
- [ ] `remind me my period coming in 5 days` → 点 **Create** → 在**日历**里能看到
- [ ] `make it one hour later` → 点 **Change** → 日历里的时间晚了 1 小时
- [ ] `每天提醒我喝水` → 点**创建** → 日历里每天都有
- [ ] `取消喝水的提醒` → 点**取消提醒** → 日历里没有了
- [ ] 再说一条提醒，点 **No thanks** → 日历里没有新增

## 4. 反馈

截一张图，写三句话：我说了什么，它做了什么，我希望它怎样。
