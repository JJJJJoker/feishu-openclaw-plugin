# 飞书多机器人协作功能 PRD

## 产品概述

### 背景

飞书多机器人协作功能允许在一个群聊中配置多个机器人，它们可以互相通信、协作完成任务，形成团队工作模式。

### 核心问题

机器人发送的消息不会通过飞书平台的 `im.message.receive_v1` 事件推送到 WebSocket 连接，导致机器人收不到另一个机器人的消息。这是飞书平台的设计限制。

### 解决方案

当一个机器人发送消息成功后，立即在本地广播该消息给其他机器人账号，实现机器人间的通信。

---

## 功能需求

### 1. Bot-to-Bot 通信

**需求描述**：多个机器人可以在同一群聊中互相对话。

**功能要点**：
- 支持多个机器人账号配置
- 机器人发送的消息自动广播给其他协作者
- 每个机器人独立处理收到的消息

### 2. 团队协作

**需求描述**：通过角色系统协调多机器人工作。

**功能要点**：
- **Coordinator（协调者）**：负责分配任务、协调团队成员、请求用户决策
- **Member（成员）**：执行分配的任务、汇报进度、请求澄清

### 3. Mention 协议

**需求描述**：使用特定格式指定消息目标机器人。

**协议格式**：

| 格式 | 说明 | 示例 |
|------|------|------|
| 单别名 | 指定单个目标 | `[TO: #alias1] 内容` |
| 多别名 | 同时mention多个Bot | `[TO: #alias1 #alias2] 内容` |
| 多行格式 | 分别给不同Bot发消息 | 每个Bot独立一个块 |

**设计原则**：
- 每个mention块独立广播
- 内容隔离，每个Bot只收到属于自己的内容
- 用户可见性保留，群聊中用户可以看到完整对话上下文

### 4. 轮数控制

**需求描述**：防止机器人之间无限循环对话（消息风暴）。

**控制策略**：

| 当前轮数 | 处理方式 |
|---------|---------|
| 最后一轮之前 | 正常广播 |
| 最后一轮 | 注入警告提示，提醒总结 |
| 已达上限 | 阻止广播 |

**控制规则**：
- 只有Coordinator的mention计入轮数
- 每个聊天独立计数
- 用户发送消息时重置轮数
- 默认最大轮数为5轮

### 5. 自动 Mention

**需求描述**：Member角色响应时自动注入Coordinator Mention。

**注入条件**：
1. 当前bot是member角色
2. Coordinator已在配置中定义
3. Coordinator尚未被mentioned
4. member的触发来源是bot-to-bot event bus，且来自coordinator的mention

**预期效果**：
- Member响应任务后自动向Coordinator汇报
- 无需依赖LLM主动遵守协议
- 避免重复注入已存在的mention

### 6. 最后一轮@用户

**需求描述**：协作结束时通知触发协作的用户。

**功能要点**：
- 记录触发协作的用户ID
- 最后一轮时自动@该用户
- 确保用户能及时查看协作总结

---

## 配置说明

### 配置结构

| 字段路径 | 类型 | 必填 | 默认值 | 说明 |
|----------|------|------|--------|------|
| `botToBot.enabled` | boolean | 否 | false | 是否启用Bot协作功能 |
| `botToBot.maxRounds` | number | 否 | 5 | 最大协作轮数 |
| `botToBot.collaborators` | array | 否 | - | 协作者列表 |

### 协作者配置字段

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `alias_name` | string | 是 | Bot别名，用于Mention协议 |
| `description` | string | 否 | 功能描述，会注入到Prompt中 |
| `role` | string | 否 | 角色：`coordinator` 或 `member`，默认 `member` |
| `account_id` | string | 否 | 关联的账户ID |

### 配置示例

```yaml
channels:
  feishu:
    botToBot:
      enabled: true
      maxRounds: 5
      collaborators:
        - alias_name: "Manager"
          description: "团队协调者，负责分配任务和协调团队成员"
          role: "coordinator"
          account_id: "project_manager"
        - alias_name: "DE"
          description: "数据工程师，负责数据处理和分析"
          role: "member"
          account_id: "data_engineer"
```

---

## 角色系统

### 角色定义

| 角色 | Mention权限 | 职责 |
|------|------------|------|
| `coordinator` | 可以mention所有成员 | 介绍团队、分配任务、协调协作、请求用户决策 |
| `member` | 只能mention coordinator | 响应任务、汇报进度、请求澄清 |

### Coordinator 职责

- 理解用户需求并分配给合适的团队成员
- 协调多个成员之间的工作
- 在关键决策点询问用户
- 达到轮数上限时总结进度

### Member 职责

- 完成分配的任务
- 向Coordinator汇报进度和结果
- 遇到问题时请求Coordinator澄清或指导
- **禁止**直接mention其他Member（防止消息风暴）

### Prompt注入内容

系统会根据当前Bot的角色自动注入不同的Prompt：

**Coordinator Prompt 包含**：
- 团队成员列表及其描述
- 如何分配任务的格式说明
- 协调者职责
- 决策判断指南

**Member Prompt 包含**：
- 角色定位
- 如何与Coordinator通信
- 禁止mention其他成员的警告

---

## 业务流程

### 消息处理流程

**1. 用户消息阶段**
- 用户发送消息
- 系统重置协作轮数
- 记录触发用户ID
- 根据当前Bot角色生成团队协作Prompt
- 将Prompt注入到Agent处理流程

**2. Agent处理阶段**
- Agent根据Prompt理解可用的团队成员
- Agent输出带有Mention协议的响应（适用于所有回复方式：send、streaming-card、card、reply、update-card等）

**3. 消息解析阶段**
- 解析Agent输出中的Mention协议
- 分离出不同的mention块
- 发送原始消息到飞书（保留协议格式）
- **重要**：无论使用哪种回复方式，都必须经过此解析阶段

**4. 广播阶段**
- 检查轮数是否超限
- 为每个mention块创建广播事件
- 广播给对应的目标Bot

**5. 目标Bot处理阶段**
- 目标Bot收到广播事件
- 创建合成消息事件
- 触发消息处理流程
- 自动注入Coordinator Mention（如果是Member角色）

### Bot消息去重

为防止重复处理，系统使用消息ID和时间戳组合进行去重。

### Mention预解析

在消息发送到飞书之前，根据Agent产出的原始数据进行Mention解析：

- **解析时机**：在调用飞书API发送消息之前
- **解析来源**：使用Agent输出的原始文本，而非飞书返回的消息格式
- **广播流程**：解析mention后，同时进行消息发送和mention广播
- **设计优势**：避免依赖飞书返回的消息格式，防止因飞书消息格式变更导致解析失败

### 需要解析&广播的回复场景

Agent执行后，**所有**涉及回复的场景都必须进行Mention解析和广播：

| 回复场景 | 说明 | 解析方式 |
|----------|------|----------|
| `send` | 普通文本消息发送 | 解析原始文本中的mention |
| `streaming-card` | 流式卡片消息 | 解析最终构建的卡片内容中的mention |
| `card` | 静态卡片消息 | 解析卡片JSON中相关文本字段的mention |
| `reply` | 回复消息 | 解析回复内容中的mention |
| `update-card` | 更新卡片 | 解析更新内容中的mention |

**实现要求**：

1. **统一入口**：所有回复方法必须经过统一的mention解析流程
2. **解析顺序**：先解析mention，再发送消息，最后广播
3. **广播时机**：消息发送成功后立即广播，确保时序正确
4. **错误处理**：解析失败不应阻断消息发送，但需记录日志

---

## 验收标准

### 功能测试清单

**基础通信测试**
- [ ] 配置两个bot账户
- [ ] 启用botToBot功能
- [ ] 验证Bot A发送mention后，Bot B能收到并回复

**角色测试**
- [ ] Coordinator mention member，验证member响应
- [ ] Member响应后验证自动注入coordinator mention
- [ ] 验证member不能mention其他member（通过Prompt约束）

**轮数控制测试**
- [ ] 配置maxRounds为3
- [ ] Coordinator连续发送mention
- [ ] 最后一轮验证prompt包含警告提示
- [ ] 超过轮数验证广播被阻止
- [ ] 用户发送消息后验证轮数重置

**多Bot Mention测试**
- [ ] Coordinator发送多别名mention
- [ ] 验证每个Bot只收到属于自己的内容
- [ ] 验证内容隔离正确

**场景限制测试**
- [ ] 私聊场景不触发bot-to-bot功能
- [ ] 不在collaborators列表中的bot不参与协作

### 日志验证点

- 广播日志：显示广播目标和内容摘要
- 轮数控制日志：显示当前轮数和限制状态
- 用户消息重置日志：显示轮数重置
- 自动注入日志：显示coordinator mention注入

---

## FAQ

### Q: 为什么机器人收不到其他机器人的消息？

A: 这是飞书平台的设计限制，`im.message.receive_v1` 事件不会推送机器人发送的消息。解决方案是使用本实现的消息总线在本地广播。

### Q: 如何防止消息风暴？

A: 通过以下机制：
1. **角色区分** - Member不能mention其他Member（Prompt约束）
2. **轮数硬控制** - 代码层面阻止超过maxRounds的广播
3. **最后一轮警告** - Prompt注入警告让Coordinator优雅结束

### Q: 为什么使用 `[TO: #alias]` 而不是 `@alias`？

A:
1. `@` mention在飞书中有特殊语义，会产生实际的通知
2. `[TO: ...]` 是自定义协议，不会触发通知，更灵活
3. 协议格式清晰，支持多行内容和多别名

### Q: Card消息如何处理Mention？

A: Card消息（包括streaming-card、静态card、update-card）与其他回复方式一样，在发送前必须解析原始内容中的mention：

1. **解析时机**：在构建完Card内容后、发送到飞书之前
2. **解析来源**：从Card内容中提取文本进行mention解析
3. **广播流程**：解析mention后，同时进行Card发送和mention广播
4. **一致性保证**：与普通文本消息使用相同的解析和广播逻辑

### Q: Bot-to-Bot功能在什么场景下生效？

A: 仅在群聊场景中生效。私聊Bot时不会注入团队协作Prompt，保持Bot的独立响应能力。

### Q: 不在collaborators列表中的Bot会怎样？

A: 不会参与bot-to-bot协作：
- 不会订阅bot消息总线
- 不会收到prompt注入
- 不会处理bot-to-bot消息
- 不会重置round count
