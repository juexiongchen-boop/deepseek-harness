# OpenMontage for DSH

DSH 工作台的“视频拆解”入口：读取 OpenMontage 分析报告、浏览真实关键帧和节奏条、嵌入 Backlot，并执行本地分析与参数化视频处理。设计依据为 OpenMontage 插件方案 v1.1 和视觉设计 v1.2。

## 安装与配置

插件目录通过 profile 的 node_modules 链接解析。profile package.json 声明 `dsh-open-montage` 的本地 link 依赖；将 cordis.patch.yml 的 insert 条目合入 profile 补丁，或将包加入 dsh.profile.bundles，两者择一。宿主注入 webServer，浏览器模块注册 sidebar.workbench 的 order 31。

配置在 cordis.patch.yml。root 指向 OpenMontage，python 默认使用其 .venv，ffmpegDir 指向已有 FFmpeg/ffprobe 目录。ports、巡检周期、启动/任务超时、重试间隔、失败上限、磁盘阈值、列表上限和分析/编码默认值均可配置。outputRoot 默认是 `<root>/projects/dsh-workbench/renders`。不需要修改 OpenMontage 源码。

OpenPencil 的侧栏注册由本次部署单独移除。其 host、文件桥、自动保存、MCP 和 1420 编辑器保持注册，画布继续使用它们。

## 使用

在 DSH 侧栏打开“视频拆解”。点击节奏段选择场景，左右键切换，Home/End 跳到首尾；点击选中的关键帧或右上画面进入灯箱，Esc 返回。面板左缘可拖动，分隔线聚焦后左右键也可调整宽度，“展开”切换展开与窄抽屉。

发起拆解可输入本机视频绝对路径，或从现有报告/项目素材选择。分析深度支持 standard、deep、transcript_only。风格字段为空时标明未采集；工具本身不调用语言模型补写这些字段。

剪辑渲染支持裁剪、有序拼接、重构图、去静音、编码、片段合成与字幕烧录。它们分别调用上游 VideoTrimmer、VideoStitch、AutoReframe、SilenceCutter、VideoCompose。调用真实的 execute() 接口。合成处理视频片段；不提供多轨时间线或自动运行 AI 生产 pipeline。Remotion 动效、音频混音等上游工具没有扩展成新的本期表单。

所有任务串行，已有任务时返回 409；不能排入多项并行工作。任务成功前通过 ffprobe 验证视频流、时长和尺寸。输出为每个 job 独立目录中的 output.mp4，不覆盖源文件。成功卡提供视频预览和下载；失败卡支持查看原因及重试。分析结果使用独立 analysis_<毫秒时间戳> 目录，报告自动刷新。

任务状态保存在 renders/.jobs，重启时未完成记录标为 interrupted。历史仅显示最近配置数量，产物不自动删除。没有可量化进度时显示已用时与实际已知步骤，不生成虚构百分比。

## 路由

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | /open-montage/status | 环境、看板、磁盘、当前任务、默认设置 |
| GET | /open-montage/analyses | 报告摘要，损坏项保留错误 |
| GET | /open-montage/analysis/:id | 完整报告与关键帧 URL |
| GET | /open-montage/frame/:id/:file | 限定目录中的关键帧 |
| GET | /open-montage/assets | 项目清单内的本地视频素材 |
| POST | /open-montage/analyze | source、depth、maxKeyframes |
| POST | /open-montage/edit | source、operation 及对应参数 |
| POST | /open-montage/render | encode、compose 或 burn_subtitles 参数 |
| GET | /open-montage/jobs | 持久任务历史 |
| GET | /open-montage/job/:id | 任务状态、失败原因、输出信息 |
| GET/HEAD | /open-montage/media/:jobId | 已成功任务的 MP4，支持 Range 与 download=1 |
| GET | /open-montage/events | 状态变更 SSE，浏览器另有定时轮询 |
| POST | /open-montage/retry | 重置 Backlot 重试计数 |
| GET | /open-montage/ui | 插件自身的同源界面 |

POST 只接受 JSON，拒绝跨站 Origin 与 Sec-Fetch-Site。文件读取同时校验名称和 realpath，拒绝目录穿越及 junction/symlink 逃逸；媒体 URL 使用任务编号，不接受任意磁盘路径。输入视频允许本机绝对路径，这是本地单用户工具的授权范围。部署依赖 DSH 的本机访问限制，不应直接暴露到公网。

Backlot 已运行则收养；卸载不杀外部实例。插件自起的进程由它负责探活、重试和回收。Python/FFmpeg 使用直接参数调用、隐藏窗口与过滤后的环境；超时或卸载时停止自己拥有的进程树并等待退出。错误、退出码、信号、超时分别记录。

## 验证

`node --test tests/host.test.mjs` 覆盖报告损坏、跨站提交、非法输入、路径逃逸与子进程超时。真实环境另需验证分析、新报告、实际视频处理、Range 播放、Backlot 自起/恢复/回收，以及完整 DSH 浏览器界面。部署证据单独保存在部署记录目录。

关键实现取舍见 IMPLEMENTATION.md。
