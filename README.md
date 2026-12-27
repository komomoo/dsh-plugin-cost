# 用量价格

极简的 dsh 费用显示插件，由 dsh 编写

![](./1798278934458.jpg)

在 DSH 会话里把模型 token 用量换算成人民币估算价格：

- 每轮回答的操作栏里，显示在内置“用量”与时间之间。
- 输入框下方，显示在会话的 token 用量和缓存命中率之后、上下文百分比之前。

两处都是 `¥x.xx`。鼠标悬停可看到估算说明。

## 计算方法

复用 [dsh-cost-meter](https://github.com/Han-1413141/dsh-cost-meter) 的计费规则，而不是根据会话总 token 直接乘一个单价：

- 每次请求按缓存未命中输入、缓存读取、缓存写入和输出分别计价；缓存写入没有单独价格时沿用参考项目的回落规则。
- 以每次请求的开始时间选择价格档位：首次请求取 `step/start`，自动重试取 `llm/retry-started`。北京时间周一至周五 09:00–12:00、14:00–18:00 为高峰，其余时间、周末与法定节假日为谷价；调休上班的周末仍算周末。
- 使用人民币官方价表，并保留历史调价：`deepseek-flash` / `deepseek-v4.1-flash` / `deepseek-v4-flash` 在 2026-09-10 12:00（北京时间）前使用旧价，`deepseek-v4-pro` 支持当前价与峰谷生效前的历史基础价。
- 流式样本和最终样本按同一 `(turn, step)` 替换，不重复累计；重试会作为新的请求计入；fork 继承的历史用量不重复计费。
- 仅对 DeepSeek 官方渠道（`deepseek-official`、`deepseek-account` 等）的 `deepseek-flash`、`deepseek-v4-pro` 及其已列出的别名计价。其他渠道或未知模型显示 `—`，不会套用官方价。
- 只统计界面 token 用量所对应的模型 token 费用，不包含网页搜索、抓取、文件解析等另行计费项目，也不是对官方账单的精确复刻。

价格与规则来源：

- <https://api-docs.deepseek.com/zh-cn/quick_start/pricing/>
- 2027 年法定节假日：<https://www.gov.cn/zhengce/content/202611/content_7085101.htm>
- 计费/峰谷实现参考：<https://github.com/Han-1413141/dsh-cost-meter>

## 兼容性

不声明 `engines.dsh`，任何 DSH 版本都允许加载。内置操作栏在“用量”后没有独立 slot，因此每轮价格使用
`conversation.chat.turnTail` 中的隐藏锚点，并以 `createPortal` 把读数插入同一
`[data-turn-tail]` 内的用量触发器之后。这个定位依赖内置操作栏的
`aria-haspopup="dialog"` 和 `data-turn-tail` 标记；升级 DSH 后应回归验证此处。

插件只新增自己的 `dshPluginCost` 会话 projection 与两个界面读数，不修改内置
projection、价表或其他插件。
