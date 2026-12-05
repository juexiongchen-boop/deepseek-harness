# media-autodisplay

[English](README.md) | 中文

可选的本地目录媒体扫描器。内置 agent preset 使用显式 `show_image` / `show_video` 工具：目录修改时间无法识别生成文件的会话。扫描器消息保留在对话记录中，但从模型投影排除。

## 行为与配置

`turn/start` 记录每个会话的开始时间。非 `error` 的 `turn/end` 之后，延迟扫描遍历会话 cwd，查找修改时间不早于轮次开始的 PNG/JPEG/WebP/GIF 或 MP4/WebM/MOV 文件。插件按会话去重，在部署媒体限制内提交附件，并追加插件消息供现有图片和视频画廊展示。扫描、提交或追加失败不会使轮次报错。

```yaml
- id: media-autodisplay
  name: '@deepseek-ai/dsh-media-autodisplay'
  config:
    disabled: false
    maxDepth: 10
    maxFiles: 12
    skipDirs:
      - node_modules
      - .git
      - canvas
```

所有字段均可选，默认值如上。自定义 preset 显式挂载该插件才启用扫描；standard、code 和 cordis 不挂载它。插件消费宿主附件存储，不提供服务，因此不需要 realm。

## Model Experience

无，因为会话投影排除扫描器消息，且插件不注册模型工具或提示段落。

#### KV Cache effect

展示附件不贡献模型输入 token，也不改变请求前缀。

## Known Limitations and Deferred Work

- 扫描器要求本地文件系统和绝对会话 cwd，并跳过配置的目录名。修改时间无法确定共享目录中并发会话的媒体归属。需要明确会话归属时，应使用显式展示工具。
