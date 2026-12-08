# Codex Viewer for Antigravity

简体中文 · [English](README.md)

在 Google Antigravity（AGY）里查看本机的 Codex 会话。如果你用 `codex exec resume` 在后台继续任务，可以同时打开面板查看最新消息、执行过的命令和工具结果。插件直接读取会话记录，无需启动 Codex，也不会占用会话写锁。

## 安装

需要 macOS 或 Linux、Bash、支持 MCP App 插件的 Antigravity，以及带有 `node:sqlite` 的 **Node.js 22.13.0 或更高版本**。仓库已附带构建产物，安装插件无需运行 `npm install`。

```sh
git clone https://github.com/yzllovell/codex-viewer.git
cd codex-viewer
plugin_dir="$HOME/.gemini/config/plugins/codex-viewer"
mkdir -p "$plugin_dir"
cp -R assets bin dist plugin.json mcp_config.json LICENSE README.md README.zh-CN.md "$plugin_dir/"
```

也可以从 GitHub 的 **Code → Download ZIP** 下载并解压，在解压目录中从 `plugin_dir=...` 那一行开始执行。更新时，在源码目录运行 `git pull` 或下载新版 ZIP，再复制一次发布文件。

登录并重启 Antigravity，从左侧栏或右侧面板的 **+** 菜单打开 **Codex Viewer**。在列表里选择一个会话即可阅读。

## 面板里可以看什么

- **按项目找会话。** 浏览 Codex Desktop、CLI 和后台任务的记录，搜索标题或目录，识别 Git worktree，也可以自建分组、拖动排序。
- **读完整个任务。** 打开会话时先显示最近 12 轮，可继续向前翻阅。面板支持 Markdown、代码复制、命令输出和图片附件，并记住每个会话的阅读位置。
- **跟进正在执行的任务。** 面板会定期刷新。运行状态根据近期事件推断，锁图标表示在磁盘上发现对应的写锁文件。
- **把线索带回 AGY。** 点击 **问 AGY**，会把当前会话的 ID、标题和工作目录发送到当前 Antigravity 对话。

## 本地数据与权限

插件通过本机标准输入输出与 Antigravity 通信。默认从 `~/.codex` 读取数据，也支持宿主环境中的 `CODEX_HOME`。它以 SQLite 只读模式打开 `state_5.sqlite`，并在可用时读取 `thread_history_1.sqlite` 和 `.codex-global-state.sqlite`。会话正文来自 rollout JSONL 文件；缺少该文件时，插件会尝试读取历史数据库。

默认列表覆盖本机各项目。打开工具收到工作目录参数 `cwd` 时，会话列表和项目计数会按该目录精确筛选。工具的文本响应只返回数量，标题、路径和偏好设置会通过 MCP 结果元数据交给宿主。Antigravity 也能访问它为面板展示的正文、预览和图片。

本地链接、磁盘图片预览和“用系统应用打开”都限定在所选会话的工作目录内，插件会先解析符号链接再检查路径。会话内嵌的图片在原文件移动后仍可查看。Markdown 里的远程图片显示为链接，点击外部链接后才会打开。

分组、排序和滚动位置等偏好保存在 `${PLUGIN_DATA}/ui-state.json`，独立运行时默认写入 `.data/ui-state.json`。这个文件可能包含本机路径和会话 ID。提交 issue 时，请使用脱敏报错或合成示例。

## 常见问题

- **找不到面板。** 确认已登录 AGY。Antigravity 2.38.0 在未登录时会跳过插件服务加载。检查插件目录下能否直接找到 `plugin.json`、`mcp_config.json`、`bin/start.sh` 和 `dist/`，然后重启 AGY。
- **Node 启动失败。** 在终端运行下面的命令检查 SQLite 支持。如果终端可以运行，但 AGY 找不到相同的 Node，可在宿主环境里把 `CODEX_VIEWER_NODE` 设为该可执行文件的绝对路径。

  ```sh
  node --input-type=module -e "import { DatabaseSync } from 'node:sqlite'; console.log(process.version)"
  ```

- **会话列表为空或数据库报错。** 确认 AGY 使用的 Codex 数据目录包含 `state_5.sqlite`，并检查归档和子代理筛选项。插件依赖该版本的表结构，Codex 更改结构后可能需要适配。
- **长会话刷新慢。** 日志发生变化时会重新读取并解析整份 rollout 文件，持续写入的大日志可能需要更长时间。
- **卸载。** 退出 AGY，移除安装时创建的 `codex-viewer` 插件目录。如需清除偏好，也可移除该插件自己的数据目录。

## 开发与验证

```sh
npm ci
npm run build
npm test
```

构建脚本会将面板、MCP 服务端和第三方许可写入 `dist/`。修改源码后，请一并提交更新的构建产物。集成测试在临时目录中使用合成 Codex 数据库，直接运行发布文件。CI 在 macOS 和 Linux 上重新构建、比对产物并运行测试。

反馈兼容性问题时，请附上操作系统、AGY 和 Node 版本、安装方式，以及脱敏后的报错或复现示例。

## 许可

项目采用 [MIT 许可证](LICENSE)。打包依赖的许可及版权声明见[第三方许可清单](dist/THIRD-PARTY-NOTICES.txt)。
