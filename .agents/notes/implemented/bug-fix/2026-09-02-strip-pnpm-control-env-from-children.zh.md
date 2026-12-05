# Agent Note：子进程不继承 pnpm 的包管理控制项

Status: implemented

[English](2026-09-02-strip-pnpm-control-env-from-children.md) | 中文

## 问题

pnpm 会在自己运行的命令环境中添加 `npm_config_manage_package_manager_versions`。嵌套的 npm CLI 不认识这项 pnpm 配置，会把它报告为未知环境配置，并警告 npm 下一个大版本将拒绝它。当 MCP stdio 传输使用 `npx` 启动服务器时会直接暴露这个问题，但任何从共享环境构造的子进程都可能继承该配置。

该变量只控制父级 pnpm 调用如何选择包管理器版本，不是 registry、代理、认证或子进程输入。

## 决策

`scrubbedParentEnv()` 在清理形似凭据的名称和 `DSH_*` 父进程值时，也不区分大小写地删除 `npm_config_manage_package_manager_versions`。显式子进程 `env` 在清理后合并，因此仍可刻意恢复它。

这条规则位于共享子进程包，因为普通 spawn、终端 spawn 和由 SDK 自行管理的传输都把该函数作为共用的环境策略。

## 备选方案

- **包装每一条使用 `npx` 的 MCP 命令。** Shell 包装器可以在某一个服务器启动前清除变量，但每个 Profile 和未来所有基于 npm 的子进程都要重复这个补丁。
- **删除所有 `npm_config_*` 变量。** 这会一并丢弃嵌套包管理命令合理使用的 registry、代理、证书和缓存配置。
- **忽略警告。** npm 已明确说明下一个大版本将不再接受未知环境配置，保持现状会让目前可启动的 MCP 依赖已弃用行为。

## 影响

嵌套 npm 命令不再从父进程继承 pnpm 的版本管理开关。其他 npm 配置仍然可用，调用方也可通过子进程 `env` 是显式恢复它。

## 测试

子进程服务测试把会产生警告的小写变量放入环境，并验证 `scrubbedParentEnv()` 删除它的同时保留普通变量和 `PATH`。
