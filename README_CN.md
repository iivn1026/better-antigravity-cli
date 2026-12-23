# agy-deck

[English](README.md)

agy-deck 是 Antigravity CLI 的第三方终端界面，在原生 `agy` 对话旁显示项目文件和会话信息。

![五区布局示例，使用模拟数据展示对话、用量、项目文件和工具活动](docs/images/framed-zh.png)

## 安装

需要 Node.js 20 或更高版本、npm 和已登录的 Antigravity CLI。先执行 `node -v` 和 `agy --version`。macOS 和 Linux 的五区布局需要 tmux 3.2 及以上，安装命令见下方运行模式。

从 GitHub 下载 ZIP 并解压，或用 Git 克隆仓库。在包含 `package.json` 的目录打开终端，按平台选择一组命令。

### macOS / Linux · Zsh 或 Bash

```sh
npm pack
npm install -g --prefix "$HOME/.local" ./agy-deck-0.5.0.tgz
"$HOME/.local/bin/agy-deck" install-shell
```

如果之前遇到 `EACCES: permission denied, mkdir '/usr/local/lib/node_modules/agy-deck'`，且当前目录已有 `agy-deck-0.5.0.tgz`，从第二行继续。`--prefix` 仅对本次安装生效，无需 `sudo`。

### Windows · Windows Terminal 中的 PowerShell

```powershell
npm.cmd pack
npm.cmd install -g --prefix "$env:APPDATA\npm" .\agy-deck-0.5.0.tgz
$env:AGY_DECK_SHELL_RC = $PROFILE
& "$env:APPDATA\npm\agy-deck.cmd" install-shell
```

Windows PowerShell 5.1 和 PowerShell 7 使用不同的启动文件。请在日常使用的版本中安装。

### 验证

新开同一种 Shell，执行 `agy`。有 tmux 时应看到五区界面，Windows Terminal 中应看到左右分栏。`agy -c` 继续上一次对话，`agy --raw` 启动原版。`agy --version` 显示原版版本号。

`install-shell` 在启动文件中注册 `agy` 函数。若 `agy` 仍启动原版，在 Zsh 或 Bash 中用 `type agy`，在 PowerShell 中用 `Get-Command agy`，检查命令类型是否为函数。若找不到管理命令 `agy-deck`，使用上方最后一行中的完整路径，将 `install-shell` 换成 `--version` 或 `doctor`。仅安装 Shell 函数时，`doctor` 中的插件和全局状态栏提示属于可选项。

```sh
agy
agy -c --model MODEL
agy -r CONVERSATION_ID
agy -i "Review the current diff" --sandbox
```

## 运行模式

| 环境 | 命令 | 布局 |
| --- | --- | --- |
| macOS 或 Linux，tmux 3.2 及以上 | `agy` | 单终端五区，至少 60 列 × 20 行 |
| macOS 或 Linux | `agy-deck --split --backend tmux` | tmux 左右分栏 |
| macOS 的 iTerm2，或 macOS、Linux 的 WezTerm | `agy-deck --backend iterm2` 或 `agy-deck --backend wezterm` | 终端左右分栏 |
| Windows Terminal，需 `wt.exe` 和 `agy.exe` | `agy` | 左侧原生 CLI，右侧边栏 |
| 任意终端 | `agy-deck --backend standalone` | 输出两条命令，分别在两个窗格运行 |

macOS 可用 `brew install tmux` 安装 tmux，Debian 和 Ubuntu 用 `sudo apt install tmux`，Fedora 用 `sudo dnf install tmux`。Windows 上的五区布局需要 WSL，在 Linux 发行版内安装 Node.js、`agy` 和 tmux。

`agy-deck --acp` 使用独立的单终端界面，需要 `agy acp --stdio`。可用命令和输入方式可能与原生 CLI 有差异。

## 操作

五区布局左侧从上到下为对话记录、输入框和用量。右上区包含文件、Git 变更、书签和脚本，右下区包含会话活动、步骤、Swarm 和历史会话。

| 输入 | 五区布局中的操作 |
| --- | --- |
| 在对话区滚动鼠标滚轮 | 查看之前的输出 |
| `F3` 或 `Ctrl+]` | 在输入框、右上区和右下区之间循环切换 |
| `↑` / `↓`、`←` / `→` | 在侧栏移动选中项或切换标签页 |
| 文件页按 `Enter` | 进入目录或将文件路径插入输入框 |
| 文件页按 `Ctrl+G` | `1` 在所选目录新建会话，`2` 填入 `/add-dir` 等待确认，`3` 仅浏览目录 |
| 在侧栏输入或粘贴文本 | 焦点回到输入框并写入文本 |
| `F4` | 打开设置，切换语言、主题等 |

分栏模式下，先将焦点移到侧栏，再按 `1`–`4` 切换标签页，按 `Ctrl+G` 打开目录菜单。Windows Terminal 默认使用 `Alt+←` / `Alt+→` 切换窗格。Windows Terminal 和 standalone 模式会将路径和命令复制到剪贴板，需在输入框粘贴。

Linux 剪贴板功能依赖 `wl-copy`（Wayland）、`xclip` 或 `xsel`（X11）。历史会话优先通过 `node:sqlite` 读取，缺少该模块时尝试调用 `sqlite3` 命令。

状态栏根据可用数据展示上下文占用率（Ctx）、缓存命中率（Hit）和每秒生成的 token 数（TPS）。`5h` 和 `周` 分别表示五小时和每周的剩余额度，`1d21h↻` 表示距重置还有 1 天 21 小时。上下文压缩后，`~` 表示估算值。

## 配置

默认语言为中文。`agy-deck language en` 切换到英文，`agy-deck language zh` 切换到中文。可用 `agy-deck theme nord` 设置主题。

配置、书签和会话文件默认保存在 macOS、Linux 的 `~/.config/agy-deck` 或 Windows 的 `%APPDATA%\agy-deck`。可用 `AGY_CONFIG_DIR` 指定其他目录。运行记录可能包含本地路径、命令和对话摘要。

默认启动时使用会话级配置。以下命令会修改本地文件。

| 命令 | 作用 | 撤销 |
| --- | --- | --- |
| `agy-deck install` | 安装 Shell 函数，复制插件，备份原有 `statusLine`，更新 `~/.gemini/antigravity-cli/settings.json` | `agy-deck uninstall` |
| `agy-deck install-shell` | 在 Bash、Zsh 或 PowerShell 启动文件中添加 `agy` 函数。可用 `agy --raw` 直接运行原生 CLI | `agy-deck uninstall-shell` |

## 卸载

以下命令适用于上面的安装方式。若曾执行 `agy-deck install`，把 `uninstall-shell` 换成 `uninstall`，同时移除插件并恢复原有状态栏。卸载后新开终端。配置、书签和运行记录保留在配置目录。

macOS / Linux

```sh
"$HOME/.local/bin/agy-deck" uninstall-shell
npm uninstall -g --prefix "$HOME/.local" agy-deck
```

Windows PowerShell

```powershell
$env:AGY_DECK_SHELL_RC = $PROFILE
& "$env:APPDATA\npm\agy-deck.cmd" uninstall-shell
npm.cmd uninstall -g --prefix "$env:APPDATA\npm" agy-deck
```

## 开发

```sh
npm test
node bin/agy-deck.mjs --demo --snapshot
```

离线预览使用示例对话，文件树读取当前目录。上图使用示例项目渲染。

[MIT 许可证](LICENSE)
