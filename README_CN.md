# agy-deck

[English](README.md)

agy-deck 是 Antigravity CLI 的第三方终端界面，在原生 `agy` 对话旁显示项目文件和会话信息。

![五区布局示例，使用模拟数据展示对话、用量、项目文件和工具活动](docs/images/framed-zh.png)

## 安装

需要 Node.js 20 或更高版本及 npm。使用交互模式前，先安装 Antigravity CLI 并登录，确认终端能直接运行 `agy`。

在仓库根目录执行以下命令。

```sh
npm pack
npm install -g ./agy-deck-0.5.0.tgz
agy-deck doctor
agy-deck install-shell
```

新开一个 Zsh、Bash 或 PowerShell 终端，输入 `agy` 启动五区或分栏界面。`agy -c` 继续上一次对话，`agy --raw` 直接运行原生 CLI。管道输入、`agy --version` 和 `agy login` 等原生命令直接交给 Antigravity CLI 处理。

```sh
agy
agy -c --model MODEL
agy -r CONVERSATION_ID
agy -i "Review the current diff" --sandbox
```

`install-shell` 会在 Shell 启动文件中添加函数。在 Windows Terminal 中请用 PowerShell 执行。如需指定配置文件，可先执行 `$env:AGY_DECK_SHELL_RC = $PROFILE`。移除软件包前执行 `agy-deck uninstall-shell`。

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

## 开发

```sh
npm test
node bin/agy-deck.mjs --demo --snapshot
```

离线预览使用示例对话，文件树读取当前目录。上图使用示例项目渲染。

[MIT 许可证](LICENSE)
