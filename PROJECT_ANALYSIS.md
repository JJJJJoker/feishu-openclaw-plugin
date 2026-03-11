# Feishu OpenClaw Plugin 项目分析文档

> 生成时间：2024-03
> 项目版本：2026.3.8

---

## 一、项目概述

### 1.1 基本信息

| 项目 | 值 |
|------|-----|
| **项目名称** | `@larksuiteoapi/feishu-openclaw-plugin` |
| **版本** | 2026.3.8 |
| **开发者** | ByteDance / 飞书开放平台团队 |
| **许可证** | MIT |

### 1.2 项目作用

这是一个**飞书/Lark 官方插件**，用于 OpenClaw AI 框架。它实现了 AI 机器人与飞书生态系统的深度集成，使 AI 能够直接读写：

- 📱 **消息** - 群聊/私聊、发送/回复/搜索
- 📄 **云文档** - 创建/读取/更新
- 📊 **多维表格** - 完整的 CRUD、27 种字段类型
- 📅 **日历** - 日程管理、忙闲查询
- ✅ **任务** - 任务管理、子任务、评论
- 📁 **云盘** - 文件管理
- 📚 **知识库** - Wiki 管理

### 1.3 技术栈

```
运行时:     Node.js v22+
语言:       JavaScript (ES Modules) + TypeScript 类型定义
SDK:        @larksuiteoapi/node-sdk (飞书官方 SDK)
验证:       Zod + TypeBox
架构:       插件系统 + WebSocket 事件驱动
```

### 1.4 代码统计

- **总代码行数**: 约 10,979 行 JavaScript 代码
- **主要模块**: 13 个核心模块
- **工具类别**: 10+ 个 OAPI 工具类别
- **AI 技能**: 10 个预定义技能

---

## 二、项目架构

### 2.1 目录结构

```
feishu-openclaw-plugin/
├── index.js              # 插件入口
├── src/
│   ├── channel/          # 频道插件（WebSocket、目录服务、入职流程）
│   ├── core/             # 核心模块（客户端、账户、Token、权限）
│   ├── messaging/        # 消息处理（入站/出站/转换器）
│   ├── tools/            # AI 工具集（OAPI + MCP）
│   ├── card/             # 交互式卡片系统
│   ├── commands/         # 命令处理（/feishu_*）
│   └── workspace/        # 工作区集成
└── skills/               # AI 技能定义（10 个）
```

### 2.2 核心模块

| 模块 | 路径 | 作用 |
|------|------|------|
| 频道插件 | `src/channel/plugin.js` | 实现 ChannelPlugin 接口 |
| Lark 客户端 | `src/core/lark-client.js` | SDK 客户端管理、WebSocket 连接 |
| 消息管道 | `src/messaging/inbound/handler.js` | 7 阶段消息处理 |
| 工具系统 | `src/tools/oapi/` | 飞书 Open API 封装 |

---

## 三、入站消息处理（7 阶段管道）

### 3.1 管道概览

```
飞书事件 → [1]账户解析 → [2]事件解析 → [3]发送者增强
        → [4]策略门控 → [5]用户名预取 → [6]内容解析 → [7]AI分发
```

### 3.2 阶段详解

#### 阶段 1：账户解析
**文件**: `handler.js:37-40`

```javascript
const account = getLarkAccount(cfg, accountId);
const feishuCfg = account.config;
```

**作用**: 获取飞书账户配置和运行时环境

---

#### 阶段 2：事件解析
**文件**: `parse.js:55-145`

**作用**: 将原始飞书事件转换为标准化的 `MessageContext`

**关键步骤**:
1. 构建 Mention 信息映射
2. 交互式卡片增强（API 补全）
3. 调用消息类型转换器

**输出结构**:
```javascript
{
    chatId, messageId, senderId, chatType,
    rootId, parentId, threadId,
    content,                    // 转换后的文本
    contentType, resources,     // 资源描述符
    mentions, createTime,
    rawMessage, rawSender
}
```

---

#### 阶段 3：发送者增强（轻量级）
**文件**: `enrich.js:39-73`

**作用**: 解析发送者显示名称，跟踪权限错误

```javascript
// 仅对真实用户解析（bot/app 不支持）
if (ctx.rawSender?.sender_type !== "user") {
    return { ctx };
}

const senderResult = await resolveSenderName({
    account,
    senderOpenId: ctx.senderId,
    log,
});
```

**权限错误跟踪**（带冷却机制）:
```javascript
if (senderResult.permissionError) {
    const now = Date.now();
    const lastNotified = permissionErrorNotifiedAt.get(appKey) ?? 0;
    if (now - lastNotified > PERMISSION_ERROR_COOLDOWN_MS) {
        permissionErrorNotifiedAt.set(appKey, now);
        permissionError = senderResult.permissionError;
    }
}
```

---

#### 阶段 4：策略门控
**文件**: `gate.js:60-254`

**作用**: 访问控制检查

**群聊双层控制**:
```
Layer 1: 群组级别访问（SDK resolveGroupPolicy）
Layer 2: 发送者级别访问（白名单匹配）
```

| groupPolicy | 行为 |
|-------------|------|
| `disabled` | 所有消息拒绝 |
| `open` | 所有发送者允许 |
| `allowlist` | 仅白名单内发送者允许 |

**私聊四种模式**:
| dmPolicy | 行为 |
|----------|------|
| `disabled` | 完全禁用 |
| `open` | 开放给所有人 |
| `allowlist` | 白名单模式 |
| `pairing` | 配对模式（默认） |

**@提及要求**:
```javascript
if (requireMention && !mentionedBot(ctx)) {
    return {
        allowed: false,
        reason: "no_mention",
        historyEntry: {  // 记录到历史，用于后续上下文
            sender: ctx.senderId,
            body: `${ctx.senderName}: ${ctx.content}`,
            timestamp: Date.now(),
            messageId: ctx.messageId,
        },
    };
}
```

---

#### 阶段 5：用户名预取
**文件**: `enrich.js:82-106`

**作用**: 批量预热用户名缓存

```javascript
// 1. 从事件 payload 播种已知名称
for (const m of ctx.mentions) {
    if (!m.isBot && m.openId && m.name) {
        cache.set(m.openId, m.name);
    }
}

// 2. 批量解析缺失的名称
const toResolve = cache.filterMissing([...openIds]);
if (toResolve.length > 0) {
    await batchResolveUserNames({ account, openIds: toResolve, log });
}
```

---

#### 阶段 6：内容解析（并行）
**文件**: `handler.js:81-94` + `enrich.js:118-228`

**作用**: 下载媒体文件和解析引用消息

```javascript
// 并行执行
const [mediaResult, quotedContent] = await Promise.all([
    resolveMedia(enrichParams),
    resolveQuotedContent(enrichParams),
]);

// 替换 file-key 为本地路径
if (mediaResult.mediaList.length > 0) {
    ctx = {
        ...ctx,
        content: substituteMediaPaths(ctx.content, mediaResult.mediaList),
    };
}
```

---

#### 阶段 7：AI 分发
**文件**: `dispatch.js:441-523`

**作用**: 构建完整上下文并分发到 AI Agent

**分发上下文构建**:
```javascript
const route = core.channel.routing.resolveAgentRoute({
    cfg,
    channel: "feishu",
    accountId: account.accountId,
    peer: { kind: isGroup ? "group" : "direct", id: ... }
});
```

**两种分发路径**:
- **系统命令**: 纯文本回复，无流式卡片
- **普通消息**: 流式卡片，支持中止

---

### 3.3 数据流图

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                     handleFeishuMessage() 主入口                             │
│                         handler.js:34-173                                    │
└─────────────────────────────────────────────────────────────────────────────┘
                                    │
    ┌───────────────────────────────┼───────────────────────────────┐
    │                               ▼                               │
    │  ┌─────────────────────────────────────────────────────────┐  │
    │  │ 阶段 1: 账户解析                                         │  │
    │  │ → getLarkAccount(cfg, accountId)                        │  │
    │  └─────────────────────────────────────────────────────────┘  │
    │                               │                               │
    │                               ▼                               │
    │  ┌─────────────────────────────────────────────────────────┐  │
    │  │ 阶段 2: 事件解析                                         │  │
    │  │ → 构建 mentionMap / mentionList                         │  │
    │  │ → 调用 convertMessageContent() (23 种转换器)            │  │
    │  └─────────────────────────────────────────────────────────┘  │
    │                               │                               │
    │                               ▼                               │
    │  ┌─────────────────────────────────────────────────────────┐  │
    │  │ 阶段 3: 发送者增强（轻量级，门控前）                       │  │
    │  │ → resolveSenderName() 解析显示名称                       │  │
    │  │ → 权限错误跟踪（带冷却机制）                              │  │
    │  └─────────────────────────────────────────────────────────┘  │
    │                               │                               │
    │                               ▼                               │
    │  ┌─────────────────────────────────────────────────────────┐  │
    │  │ 阶段 4: 策略门控                                         │  │
    │  │ 群聊: Layer1(群组访问) → Layer2(发送者访问) → @提及检查   │  │
    │  │ 私聊: disabled/open/allowlist/pairing 四种模式          │  │
    │  └─────────────────────────────────────────────────────────┘  │
    │                               │                               │
    │                    [allowed: false] → return                   │
    │                               │                               │
    │                               ▼                               │
    │  ┌─────────────────────────────────────────────────────────┐  │
    │  │ 阶段 5: 用户名预取（门控后）                              │  │
    │  │ → 从事件 payload 播种已知名称                            │  │
    │  │ → 批量解析缺失的 openId → name                          │  │
    │  └─────────────────────────────────────────────────────────┘  │
    │                               │                               │
    │                               ▼                               │
    │  ┌─────────────────────────────────────────────────────────┐  │
    │  │ 阶段 6: 内容解析（并行）                                  │  │
    │  │ ┌─────────────────────┐ ┌─────────────────────┐        │  │
    │  │ │ resolveMedia()      │ │ resolveQuotedContent()│       │  │
    │  │ │ → 下载图片/文件/音频 │ │ → 获取引用消息内容    │       │  │
    │  │ └─────────────────────┘ └─────────────────────┘        │  │
    │  │            │ Promise.all() 并行执行 │                   │  │
    │  └─────────────────────────────────────────────────────────┘  │
    │                               │                               │
    │                               ▼                               │
    │  ┌─────────────────────────────────────────────────────────┐  │
    │  │ 阶段 7: AI 分发                                          │  │
    │  │ → buildDispatchContext(): 路由解析 + 系统事件            │  │
    │  │ → resolveThreadSessionKey(): 线程会话隔离                │  │
    │  │ → buildInboundPayload(): 构建完整入站负载                │  │
    │  │ 分发路径:                                                │  │
    │  │ ├─ isCommand → dispatchSystemCommand() (纯文本)         │  │
    │  │ └─ 否则    → dispatchNormalMessage() (流式卡片)         │  │
    │  └─────────────────────────────────────────────────────────┘  │
    └───────────────────────────────────────────────────────────────┘
```

---

## 四、消息类型转换器

### 4.1 转换器架构

**文件**: `src/messaging/converters/`

```javascript
// content-converter.js
export async function convertMessageContent(raw, messageType, ctx) {
    const fn = converters.get(messageType) ?? converters.get("unknown");
    return fn(raw, ctx);
}
```

**统一接口**:
```javascript
interface ConverterResult {
    content: string;           // AI 可读的文本
    resources: ResourceDescriptor[];  // 资源描述符（用于后续下载）
}
```

### 4.2 支持的消息类型（23 种）

| 类型 | 转换器 | 输出格式示例 |
|------|--------|-------------|
| `text` | `text.js` | `你好 @张三` |
| `post` | `post.js` | 富文本转 Markdown |
| `image` | `image.js` | `![image](img_v3_xxx)` |
| `file` | `file.js` | `<file key="xxx" name="doc.pdf"/>` |
| `audio` | `audio.js` | `<audio key="xxx" duration="30s"/>` |
| `video` | `video.js` | `<video key="xxx"/>` |
| `sticker` | `sticker.js` | `<sticker key="xxx"/>` |
| `interactive` | `interactive.js` | 提取卡片文本内容 |
| `merge_forward` | `merge-forward.js` | 递归展开子消息树 |
| `location` | `location.js` | `[Location] 名称 + 坐标` |
| `share_chat` | `share-chat.js` | 分享的群聊信息 |
| `share_user` | `share-user.js` | 分享的用户信息 |
| `calendar` | `calendar.js` | 日历事件信息 |
| `system` | `system.js` | 系统消息 |
| `hongbao` | `hongbao.js` | 红包消息 |
| `folder` | `folder.js` | 文件夹分享 |
| `vote` | `vote.js` | 投票消息 |
| `todo` | `todo.js` | 任务消息 |
| `video_chat` | `video-chat.js` | 视频通话 |
| ... | ... | ... |

### 4.3 转换示例

#### 示例 1：文本消息

**输入（飞书原始 JSON）**:
```json
{
  "message_type": "text",
  "content": "{\"text\":\"你好 _user_1 请查看这份报告\"}",
  "mentions": [
    { "key": "_user_1", "id": { "open_id": "ou_abc123" }, "name": "张三" }
  ]
}
```

**转换过程**:
```javascript
// text.js
export const convertText = (raw, ctx) => {
    const parsed = safeParse(raw);  // 解析 JSON
    const text = parsed?.text ?? raw;  // 提取 text 字段
    const content = resolveMentions(text, ctx);  // 替换 @提及
    return { content, resources: [] };
};
```

**输出**:
```javascript
{
    content: "你好 @张三 请查看这份报告",
    resources: []
}
```

---

#### 示例 2：图片消息

**输入**:
```json
{
  "message_type": "image",
  "content": "{\"image_key\":\"img_v3_02abc_xyz\"}"
}
```

**转换过程**:
```javascript
// image.js
export const convertImage = (raw) => {
    const parsed = safeParse(raw);
    const imageKey = parsed?.image_key;
    if (!imageKey) {
        return { content: "[image]", resources: [] };
    }
    return {
        content: `![image](${imageKey})`,  // Markdown 格式
        resources: [{ type: "image", fileKey: imageKey }],
    };
};
```

**输出**:
```javascript
{
    content: "![image](img_v3_02abc_xyz)",
    resources: [{ type: "image", fileKey: "img_v3_02abc_xyz" }]
}
```

---

#### 示例 3：合并转发消息（最复杂）

**特点**:
- 唯一的**异步**转换器
- 单次 API 调用获取所有嵌套子消息
- 递归展开任意深度的嵌套

**转换过程**:
```javascript
// merge-forward.js
export const convertMergeForward = async (_raw, ctx) => {
    const { messageId, fetchSubMessages, batchResolveNames, resolveUserName } = ctx;

    if (!fetchSubMessages) {
        return { content: "<forwarded_messages/>", resources: [] };
    }

    // 1. 单次 API 调用获取所有子消息
    const items = await fetchSubMessages(messageId);

    // 2. 构建树形结构
    const childrenMap = buildChildrenMap(items, messageId);

    // 3. 批量解析发送者名称
    const senderIds = collectSenderIds(items, messageId);
    await batchResolveNames(senderIds);

    // 4. 递归格式化树
    const content = await formatSubTree(messageId, childrenMap, resolveUserName);

    return { content, resources: [] };
};
```

**输出格式**:
```
<forwarded_messages>
[2024-03-08T10:00:00+08:00] Alice (om_sub1):
    大家看这个
[2024-03-08T10:01:00+08:00] Bob (om_sub2):
    ![image](img_v3_xxx)
[2024-03-08T10:02:00+08:00] Charlie (om_sub3):
    <forwarded_messages>
    [2024-03-08T09:30:00+08:00] David (om_nested):
        嵌套的转发内容
    </forwarded_messages>
</forwarded_messages>
```

---

### 4.4 @提及处理

```javascript
// content-converter.js
export function resolveMentions(text, ctx) {
    if (ctx.mentions.size === 0) return text;
    let result = text;

    for (const [key, info] of ctx.mentions) {
        if (info.isBot && ctx.stripBotMentions) {
            // 移除 bot 提及
            result = result
                .replace(new RegExp(`@${escapeRegExp(info.name)}\\s*`, "g"), "")
                .replace(new RegExp(escapeRegExp(key) + "\\s*", "g"), "");
        } else {
            // 替换为可读的 @name
            result = result.replace(new RegExp(escapeRegExp(key), "g"), `@${info.name}`);
        }
    }
    return result;
}
```

---

## 五、发送者增强

### 5.1 用户名缓存系统

**文件**: `src/messaging/inbound/user-name-cache.js`

```javascript
export class UserNameCache {
    map = new Map();        // LRU 缓存
    maxSize = 500;          // 最大条目数
    ttlMs = 30 * 60 * 1000; // 30 分钟过期

    get(openId) { ... }     // 获取缓存
    set(openId, name) { ... }  // 写入缓存
    filterMissing(openIds) { ... }  // 筛选未缓存的 ID

    evict() {
        while (this.map.size > this.maxSize) {
            const oldest = this.map.keys().next().value;
            this.map.delete(oldest);
        }
    }
}
```

### 5.2 名称解析流程

**单用户解析**:
```javascript
export async function resolveUserName(params) {
    const { account, openId, log } = params;
    const cache = getUserNameCache(account.accountId);

    // 1. 检查缓存
    if (cache.has(openId)) {
        return { name: cache.get(openId) ?? "" };
    }

    // 2. 调用飞书 API
    const client = LarkClient.fromAccount(account).sdk;
    const res = await client.contact.user.get({
        path: { user_id: openId },
        params: { user_id_type: "open_id" },
    });

    // 3. 提取名称（多种字段兼容）
    const name = res?.data?.user?.name ||
        res?.data?.user?.display_name ||
        res?.data?.user?.nickname ||
        res?.data?.user?.en_name ||
        "";

    // 4. 写入缓存
    cache.set(openId, name);

    return { name: name || undefined };
}
```

**批量解析**（最多 50 个/次）:
```javascript
export async function batchResolveUserNames(params) {
    const { account, openIds, log } = params;
    const cache = getUserNameCache(account.accountId);

    // 1. 筛选未缓存的 ID
    const missing = [...new Set(cache.filterMissing(openIds))];
    if (missing.length === 0) return cache.getMany(openIds);

    // 2. 分块调用 API（每块 50 个）
    for (let i = 0; i < missing.length; i += BATCH_SIZE) {
        const chunk = missing.slice(i, i + BATCH_SIZE);
        const res = await client.contact.user.batch({
            params: { user_ids: chunk, user_id_type: "open_id" }
        });

        // 3. 写入缓存
        for (const item of res?.data?.items ?? []) {
            cache.set(item.open_id, item.name || "");
        }
    }

    return cache.getMany(openIds);
}
```

### 5.3 权限错误处理

```javascript
// 当 API 返回权限错误时
const permErr = extractPermissionError(err);
if (permErr) {
    // 缓存空名称，避免重复请求
    cache.set(openId, "");
    return { permissionError: permErr };
}
```

**权限错误通知**（在 AI 分发时）:
```javascript
const permissionNotifyBody = `[System: The bot encountered a Feishu API permission error.
Please inform the user about this issue and provide the permission grant URL for the admin to authorize.
Permission grant URL: ${grantUrl}]`;
```

---

## 六、线程隔离

### 6.1 概述

线程隔离允许在话题群（topic group）中，每个话题线程拥有独立的 AI 会话上下文。

### 6.2 启用条件

**配置**:
```json
{
  "channels": {
    "feishu": {
      "threadSession": true  // 启用线程隔离
    }
  }
}
```

**触发条件**（需同时满足）:
1. `threadSession: true` 已配置
2. 群类型为话题群（`chat_mode=topic`）或线程模式（`group_message_type=thread`）
3. 消息包含 `thread_id`

### 6.3 线程能力检测

**文件**: `src/core/chat-info-cache.js`

```javascript
export async function isThreadCapableGroup(params) {
    const { cfg, chatId, accountId } = params;

    // 1. 检查缓存（1 小时 TTL）
    const cache = getChatInfoCache(accountId);
    const cached = cache.get(chatId);
    if (cached) {
        return cached.chatMode === "topic" || cached.groupMessageType === "thread";
    }

    // 2. 调用飞书 API
    const response = await client.im.chat.get({
        path: { chat_id: chatId },
        params: { user_id_type: "open_id" }
    });

    // 3. 判断群类型
    const chatMode = response?.data?.chat_mode;           // "group" | "p2p" | "topic"
    const groupMessageType = response?.data?.group_message_type; // "chat" | "thread"

    // 4. 缓存结果
    cache.set(chatId, { chatMode, groupMessageType });

    return chatMode === "topic" || groupMessageType === "thread";
}
```

### 6.4 Session Key 生成

**文件**: `src/messaging/inbound/dispatch.js`

```javascript
async function resolveThreadSessionKey(params) {
    const { cfg, account, chatId, threadId, baseSessionKey } = params;

    // 1. 检查配置
    if (account.config?.threadSession !== true) return undefined;

    // 2. 检查群类型
    const threadCapable = await isThreadCapableGroup({ cfg, chatId, accountId });
    if (!threadCapable) return undefined;

    // 3. 生成线程 session key
    const { sessionKey } = resolveThreadSessionKeys({
        baseSessionKey,
        threadId,
        parentSessionKey: baseSessionKey,
        normalizeThreadId: (id) => id  // 飞书 thread ID 区分大小写
    });

    return sessionKey;
}
```

**Session Key 格式**:

| 场景 | Session Key |
|------|-------------|
| 无线程 | `feishu:ou_alice:oc_group123` |
| 有线程 | `feishu:ou_alice:oc_group123:thread:omt_abc456` |

### 6.5 隔离范围

| 功能 | 无线程隔离 | 有线程隔离 |
|------|-----------|-----------|
| **会话上下文** | 群内共享 | 每线程独立 |
| **历史记录** | 群级存储 | 线程级存储 |
| **任务队列** | 群级队列 | 线程级队列 |
| **中止响应** | 群级中止 | 线程级中止 |

### 6.6 实际例子

**场景**：话题群中的两个线程

**群配置**:
```json
{
  "chat_id": "oc_topic_group",
  "chat_mode": "topic"
}
```

**线程 1（Python 讨论）**:
```json
{
  "thread_id": "omt_python_thread",
  "content": "如何学习 Python？"
}
```
→ Session Key: `feishu:user:oc_topic_group:thread:omt_python_thread`

**线程 2（JavaScript 讨论）**:
```json
{
  "thread_id": "omt_js_thread",
  "content": "React 和 Vue 哪个好？"
}
```
→ Session Key: `feishu:user:oc_topic_group:thread:omt_js_thread`

**效果**：AI 在两个线程中维护完全独立的对话上下文。

---

## 七、关键设计模式

| 模式 | 应用场景 |
|------|----------|
| **管道模式** | 7 阶段消息处理 |
| **策略模式** | 群聊/私聊多种访问策略 |
| **转换器模式** | 23 种消息类型统一接口 |
| **缓存模式** | 用户名 LRU 缓存、消息 FIFO 去重 |
| **降级模式** | 媒体上传失败降级为链接 |
| **并行优化** | 媒体下载和引用解析并行执行 |
| **短路机制** | 门控失败立即终止 |

---

## 八、关键文件路径

**核心入口**:
- `/index.js` - 插件主入口
- `/src/channel/plugin.js` - 频道插件实现
- `/src/core/lark-client.js` - SDK 客户端

**消息处理**:
- `/src/messaging/inbound/handler.js` - 入站消息处理（7 阶段管道）
- `/src/messaging/inbound/parse.js` - 事件解析
- `/src/messaging/inbound/enrich.js` - 消息增强
- `/src/messaging/inbound/gate.js` - 访问控制门
- `/src/messaging/inbound/dispatch.js` - AI 分发
- `/src/messaging/outbound/send.js` - 出站消息发送
- `/src/messaging/converters/` - 消息类型转换器

**核心模块**:
- `/src/core/accounts.js` - 账户管理
- `/src/core/tools-config.js` - 工具配置
- `/src/core/chat-info-cache.js` - 群信息缓存

**工具系统**:
- `/src/tools/oapi/index.js` - OAPI 工具注册
- `/src/tools/mcp/doc/index.js` - MCP 文档工具

---

## 九、配置示例

### 基本配置

```json
{
  "channels": {
    "feishu": {
      "enabled": true,
      "appId": "cli_xxxxxxxxxxxxxx",
      "appSecret": "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
      "domain": "feishu",
      "connectionMode": "websocket",
      "dmPolicy": "open",
      "groupPolicy": "allowlist",
      "requireMention": true,
      "threadSession": true,
      "mediaMaxMb": 30
    }
  }
}
```

### 群组级别配置

```json
{
  "channels": {
    "feishu": {
      "groups": {
        "oc_group123": {
          "enabled": true,
          "groupPolicy": "open",
          "requireMention": false,
          "skills": ["feishu-bitable", "feishu-calendar"],
          "systemPrompt": "你是一个专注于多维表格和日历管理的助手"
        },
        "*": {
          "groupPolicy": "allowlist",
          "allowFrom": ["ou_admin1", "ou_admin2"]
        }
      }
    }
  }
}
```

---

*文档结束*
