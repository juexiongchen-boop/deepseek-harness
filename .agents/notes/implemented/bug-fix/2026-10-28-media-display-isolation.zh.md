# Agent Note: 媒体展示归属会话并隔离模型输入

Status: implemented

[English](2026-10-28-media-display-isolation.md) | 中文

## Problem

将生成图片作为普通插件上下文展示，会使后续纯文本请求一直携带图片。基于 cwd 和修改时间的目录扫描也无法识别并发会话中究竟是谁生成了文件。

## Decision

[消息来源](../../../../packages/llm/llm/src/message.ts)携带可选的 `displayOnly` 元数据。[统一会话投影](../../../../packages/core/session/src/surface.ts)排除标记为 `true` 的插件消息，以及旧 `media-autodisplay` 消息。持久化追加事件仍供对话渲染器使用。旧日志无需重写，模型适配器无需按生产者过滤。

[显式展示工具](../../../../packages/fs/tool-fs/src/show-media.ts)将延迟媒体标记为仅展示，保留执行上下文确定的会话归属和 Code Mode 转运。standard、code 和 cordis preset 不挂载共享目录扫描器。用户上传、`read_image` 和未标记的插件上下文仍是模型输入。

## Alternatives considered

- 为纯文本模型过滤所有图片会改变用户主动输入语义，并隐藏不支持输入的错误。
- 比较目录快照仍无法确定重叠轮次内所生成文件的作者。
- 新增媒体事件需要另一套对话协议，同时仍须兼容旧插件消息。

## Consequences

生成媒体需要显式调用展示工具。可选扫描器包仍可使用，但不属于内置 preset。会话单元测试覆盖恢复后的保留与投影；真实 headless Loader 快照覆盖图片和视频展示、共享 cwd 的双会话、未上报文件及持久化回放。真实 Chromium 场景通过产品 Web 组合检查授权图片加载、WebM 播放、另一会话隔离和页面刷新。
