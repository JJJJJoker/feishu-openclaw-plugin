# Bot-to-Bot 协作功能 Tech Design

## Context

飞书平台的 `im.message.receive_v1` 事件不推送机器人发送的消息，导致同群中的多个机器人无法互相通信。本方案通过本地消息总线（Event Bus）在同进程内的多个账户之间广播消息，实现群聊中多机器人协作（coordinator/member角色体系、轮数控制、自动mention注入等）。

**ThreadId 隔离**：B2B 协作支持 thread 级别隔离。在话题群（topic group）中，不同话题线程的 B2B 协作完全独立——各自拥有独立的轮数计数、触发用户记录和协作状态。复用现有的 `threadScopedKey(chatId, threadId)` 函数（`chat-queue.js`）生成隔离 key。

---

## 1. 新增模块

在 `src/bot-to-bot/` 下创建5个模块：

### 1.1 `config.js` — 配置 Schema + 查询工具函数

Zod Schema 定义 `BotToBotSchema`，添加到 `FeishuConfigSchema`（顶层，非 per-account，因为 B2B 是跨账户特性）：

```js
const BotToBotCollaboratorSchema = z.object({
  alias_name: z.string(),
  description: z.string().optional(),
  role: z.enum(["coordinator", "member"]).optional(),  // 默认 "member"
  account_id: z.string().optional(),                   // 对应 accounts 中的 key，默认 "default"
});

const BotToBotSchema = z.object({
  enabled: z.boolean().optional(),           // 默认 false
  maxRounds: z.number().optional(),          // 默认 5
  collaborators: z.array(BotToBotCollaboratorSchema).optional(),
}).optional();
```

导出工具函数：
- `resolveBotToBotConfig(feishuCfg)` → 解析并返回 B2B 配置
- `findCollaboratorByAlias(config, alias)` → 按别名查找（大小写不敏感）
- `findCollaboratorByAccountId(config, accountId)` → 按账户ID查找
- `findCoordinator(config)` → 查找 coordinator 角色
- `isB2BParticipant(config, accountId)` → 判断账户是否为协作者
- `getAllowedMentionTargets(config, accountId)` → 根据角色返回可 mention 的别名列表

### 1.2 `mention-parser.js` — `[TO: #alias]` 协议解析器

纯函数，无副作用：

```js
export function parseMentionBlocks(text)
// 返回: { mentions: [{ aliases: string[], content: string }], remainingText: string }

export function hasMentionDirectives(text)
// 返回: boolean (轻量前置检查)
```

正则设计: `\[TO:\s*((?:#[\w\u4e00-\u9fff]+\s*)+)\]\s*([\s\S]*?)(?=\[TO:|$)`
- 支持中文别名
- 每个 `[TO:]` 块独立解析
- `remainingText` 为非 mention 部分

### 1.3 `round-control.js` — 轮数控制

所有方法的 key 参数使用 `scopeKey`（由 `threadScopedKey(chatId, threadId)` 生成），实现 thread 级别隔离：

```js
import { threadScopedKey } from "../channel/chat-queue.js";

class RoundControl {
  getState(scopeKey)                        // 获取轮数状态
  increment(scopeKey)                       // 仅 coordinator mention 调用
  reset(scopeKey)                           // 用户消息时重置
  setTriggerUser(scopeKey, userId)          // 记录触发用户
  checkRoundLimit(scopeKey, maxRounds)      // → { allowed, isLastRound, currentRound, maxRounds }
  sweep(ttlMs)                              // 清理过期条目
  dispose()
}

// 调用方统一使用:
const scopeKey = threadScopedKey(chatId, threadId);
roundCtl.reset(scopeKey);
roundCtl.increment(scopeKey);
```

- **按 `threadScopedKey(chatId, threadId)` 隔离计数**：同群不同线程各自独立
  - 无 threadId 时 key = `chatId`
  - 有 threadId 时 key = `chatId:thread:threadId`
- 仅 coordinator 的 mention 增加计数
- 用户发真实消息时 `reset(scopeKey)`
- `triggerUserId` 用于最后一轮 @用户通知
- Sweep 定时器使用 `setInterval().unref()` 模式（与 `dedup.js` 一致）

### 1.4 `event-bus.js` — 本地消息总线

```js
class B2BEventBus {
  subscribe(accountId, handler)     // 注册账户的消息处理器
  unsubscribe(accountId)            // 取消注册
  async broadcast(event)            // 广播给目标账户
  dispose()                         // 清理
}

export function getB2BEventBus()      // 获取模块级单例
export function disposeB2BEventBus()  // 销毁单例
```

`B2BMessageEvent` 结构：
```ts
{
  chatId: string,
  sourceAccountId: string,
  sourceAlias: string,
  targetAlias: string,
  targetAccountId: string,
  content: string,           // 本块的内容
  fullText: string,          // 完整原始文本（用于上下文）
  messageId: string,
  round: number,
  triggerUserId: string,
  threadId?: string,
}
```

- 单例模式保证跨账户共享（所有账户在同一 Node.js 进程内）
- 内部使用 `Map<accountId, handler>`
- `broadcast()` 中 handler 调用包裹 try/catch 做错误隔离

### 1.5 `prompt-builder.js` — 角色 Prompt 构建

```js
export function buildB2BSystemPrompt({ b2bConfig, accountId, existingSystemPrompt, roundInfo })
// 返回: string (拼接后的系统提示词)
```

**Coordinator Prompt** 包含：团队成员列表及描述、`[TO: #alias]` 格式说明、协调者职责、最后一轮警告（如适用）

**Member Prompt** 包含：角色定位、仅允许 mention coordinator、汇报格式、最后一轮警告（如适用）

B2B Prompt **追加**到已有的 `groupSystemPrompt` 后面（不覆盖用户配置的群组提示词）。

---

## 2. 现有文件修改

### 2.1 `src/core/config-schema.js`

在 `FeishuConfigSchema`（第182行 `.extend({})` 内）添加 `botToBot: BotToBotSchema`：
```js
export const FeishuConfigSchema = FeishuAccountConfigSchema.extend({
  accounts: z.record(z.string(), FeishuAccountConfigSchema).optional(),
  botToBot: BotToBotSchema,  // ← 新增
}).superRefine(/* ... */);
```

### 2.2 `src/channel/plugin.js`

在 `configSchema.schema.properties` 中添加 `botToBot` 对应的 JSON Schema（与 Zod 镜像）。

### 2.3 `src/channel/monitor.js`

**`monitorSingleAccount()`** 新增参数 `b2bEventBus`：
1. 在 `chatHistories` 创建后订阅 Event Bus
2. 收到 B2B 事件时构造 synthetic Feishu event，通过 `enqueueFeishuChatTask()` 入队
3. 调用 `handleFeishuMessage({ forceMention: true, skipTyping: true, b2bTriggered: true })`

**`monitorFeishuProvider()`**：创建 `getB2BEventBus()` 单例，传入每个 `monitorSingleAccount()` 调用。

**Synthetic Event 构造** (`buildSyntheticB2BEvent()`):
```js
{
  message: {
    chat_id, message_id: `b2b_${original_id}_${Date.now()}`,
    chat_type: "group", message_type: "text",
    content: JSON.stringify({ text: b2bEvent.content }),
    create_time: String(Date.now()),
    mentions: [{ key: "@_user_1", id: { open_id: botOpenId }, name: "bot" }],
    thread_id: b2bEvent.threadId || undefined,  // ← 传递 threadId 保持线程隔离
  },
  sender: {
    sender_id: { open_id: `b2b_${sourceAccountId}` },
    sender_type: "bot",
  },
}
```

**threadId 传递**：B2B 事件中的 `threadId` 会透传到 synthetic event 的 `message.thread_id`，确保目标 Bot 的消息处理和回复都在正确的线程内，包括：
- `enqueueFeishuChatTask({ threadId })` — 入正确的线程队列
- `handleFeishuMessage()` → `parseMessageEvent()` 解析出 `ctx.threadId`
- `dispatchToAgent()` → `resolveThreadSessionKey()` 生成线程级 session key
- `reply-dispatcher.js` → `replyInThread` 确保回复在同一线程

### 2.4 `src/messaging/inbound/handler.js`

在 Gate 检查通过后（第77行后）、Step 5 之前，添加：
- 检查 `!forceMention && isGroup && b2bConfig.enabled`
- 使用 `threadScopedKey(ctx.chatId, ctx.threadId)` 生成 scopeKey
- 调用 `roundCtl.reset(scopeKey)` + `roundCtl.setTriggerUser(scopeKey, senderId)`
- 将 `b2bTriggered` 标记透传到 `dispatchToAgent()`

### 2.5 `src/messaging/inbound/dispatch.js`

**`dispatchToAgent()`** 第485行处，将 `groupSystemPrompt` 从 `const` 改为 `let`，条件拼接 B2B Prompt：
```js
if (dc.isGroup && b2bConfig?.enabled && isB2BParticipant(b2bConfig, accountId)) {
  const scopeKey = threadScopedKey(dc.ctx.chatId, dc.ctx.threadId);
  groupSystemPrompt = buildB2BSystemPrompt({
    b2bConfig, accountId, existingSystemPrompt: groupSystemPrompt,
    roundInfo: roundCtl.checkRoundLimit(scopeKey, b2bConfig.maxRounds),
  });
}
```

**`dispatchNormalMessage()`** 第382行 `createFeishuReplyDispatcher()` 调用中新增 `b2bContext` 参数（包含 `b2bConfig`, `accountId`, `chatId`, `threadId`, `cfg`, `isB2BTriggered`）。`threadId` 来自 `dc.ctx.threadId`，用于广播时的 thread 隔离。

### 2.6 `src/card/reply-dispatcher.js` — 核心拦截点

`createFeishuReplyDispatcher()` 新增 `b2bContext` 参数。

**Static 模式**: 在 `deliver()` 回调（第538行）中，消息发送到飞书后，调用 `handleB2BMentions()`。

**Streaming 模式**: 在 `onIdle()` 回调（第733行）中，卡片终态化后，用 `completedText` 调用 `handleB2BMentions()`。

**`handleB2BMentions()` 逻辑**:
1. 检查 B2B 是否启用
2. `hasMentionDirectives(text)` 前置检查
3. `parseMentionBlocks(text)` 解析 mention 块
4. 使用 `threadScopedKey(chatId, threadId)` 生成 `scopeKey`
5. 对每个 mention 块：
   - 查找目标 collaborator
   - 检查角色 mention 权限 (`getAllowedMentionTargets`)
   - Coordinator mention 触发 `roundCtl.increment(scopeKey)`
   - `roundCtl.checkRoundLimit(scopeKey, maxRounds)` 检查是否允许广播
   - `bus.broadcast({ ..., threadId })` 广播事件（threadId 透传）
6. **Auto-mention 注入**: 若 `isB2BTriggered && role=member && !hasMentionDirectives(text)`，自动包装为 `[TO: #coordinator] text` 并广播
7. **最后一轮 @用户**: 轮数耗尽时通过 `sendMessageFeishu()` 发送通知消息（`replyInThread` 确保通知在正确线程内）

---

## 3. 数据流图

```
用户消息 → WebSocket → monitor.js (account A)
  → handler.js: roundCtl.reset(), setTriggerUser()
  → dispatch.js: 注入 coordinator prompt
  → Agent 输出: "[TO: #DE] 请分析数据"
  → reply-dispatcher.js deliver/onIdle
    → 消息发送到飞书 (用户可见)
    → handleB2BMentions() 解析 [TO: #DE]
      → roundCtl.increment() → round 1
      → bus.broadcast({ target: "data_engineer" })
        → monitor.js (account B) 收到 B2B event
          → buildSyntheticB2BEvent()
          → handleFeishuMessage({ forceMention: true, b2bTriggered: true })
          → dispatch.js: 注入 member prompt
          → Agent 输出: "数据分析结果..."
          → reply-dispatcher.js
            → 消息发送到飞书
            → auto-inject [TO: #Manager] (因为 role=member + b2bTriggered)
            → bus.broadcast({ target: "default" })
              → ... 循环直到 maxRounds
```

---

## 4. 关键设计决策

| 决策 | 方案 | 原因 |
|------|------|------|
| B2B 配置层级 | 顶层 `feishuCfg.botToBot` | 跨账户特性，不应属于单个 account |
| 消息解析时机 | 发送飞书后、广播前 | 保证用户先看到完整消息 |
| Auto-mention | 代码层注入 + Prompt 双保险 | 不依赖 LLM 遵守协议 |
| 轮数计数 | 仅 coordinator mention 计数 | Member 回复不应消耗轮数 |
| Synthetic event | 复用 `handleFeishuMessage` + `forceMention` | 复用完整 pipeline，最小化代码重复 |
| Event Bus | 模块级单例 | 所有账户在同一进程，简单可靠 |
| 仅群聊生效 | dispatch 中 `dc.isGroup` 检查 | PRD 要求私聊不触发 B2B |
| Thread 隔离 | `threadScopedKey(chatId, threadId)` | 复用现有 `chat-queue.js` 的隔离函数，话题群中不同线程的 B2B 协作独立 |

---

## 5. 涉及的关键文件

**新建：**
- `src/bot-to-bot/config.js`
- `src/bot-to-bot/mention-parser.js`
- `src/bot-to-bot/round-control.js`
- `src/bot-to-bot/event-bus.js`
- `src/bot-to-bot/prompt-builder.js`

**修改：**
- `src/core/config-schema.js` — 添加 BotToBotSchema (第182行)
- `src/channel/plugin.js` — 添加 botToBot JSON Schema
- `src/channel/monitor.js` — Event Bus 创建/订阅/synthetic event
- `src/messaging/inbound/handler.js` — 轮数重置 (第77行后)
- `src/messaging/inbound/dispatch.js` — Prompt 注入 (第485行) + b2bContext 传递 (第382行)
- `src/card/reply-dispatcher.js` — mention 解析与广播 (deliver 第538行, onIdle 第733行)

---

## 6. 实现顺序

1. **Phase 1**: 新建 `src/bot-to-bot/` 下5个独立模块（无外部依赖变更）
2. **Phase 2**: 修改 `config-schema.js` + `plugin.js` 添加配置 schema
3. **Phase 3**: 修改 `dispatch.js` 注入 B2B Prompt + `handler.js` 轮数重置
4. **Phase 4**: 修改 `reply-dispatcher.js` 添加 mention 拦截与广播
5. **Phase 5**: 修改 `monitor.js` 完成 Event Bus 接线
6. **Phase 6**: 端到端测试

---

## 7. 验证方案

**自动化测试**:
- `mention-parser` 单元测试：单别名、多别名、多块、Unicode、边界情况
- `round-control` 单元测试：增减、重置、sweep、isLastRound、threadScopedKey 隔离（同 chatId 不同 threadId 独立计数）
- `config` 单元测试：schema 验证、查找函数
- `event-bus` 单元测试：订阅/取消、广播路由、错误隔离

**手动测试 Checklist**:
- [ ] 配置2个bot账户，启用 botToBot
- [ ] Bot A 发送 `[TO: #DE]` → Bot B 收到并回复
- [ ] Member 响应后验证自动注入 coordinator mention
- [ ] 配置 maxRounds=3，验证轮数控制和最后一轮警告
- [ ] 用户发送新消息后验证轮数重置
- [ ] 验证 streaming card 模式下 `completedText` 被正确解析
- [ ] 验证 static 模式下 `deliver()` 中的文本被正确解析
- [ ] 私聊场景不触发 B2B
- [ ] 不在 collaborators 列表中的 bot 不参与协作
- [ ] **Thread 隔离**：在话题群的两个不同线程中同时触发 B2B 协作，验证轮数互不干扰
- [ ] **Thread 隔离**：线程 A 的 B2B 轮数耗尽不影响线程 B 的协作
- [ ] **Thread 隔离**：B2B 回复出现在正确的线程内（非群主线程）
