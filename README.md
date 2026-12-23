# agy-deck

[简体中文](README_CN.md)

agy-deck is a third-party terminal interface for Antigravity CLI. It runs the native `agy` conversation alongside a project browser and a session panel.

![Framed layout showing a conversation, usage, files and tool activity with sample data](docs/images/framed-en.png)

## Installation

Requires Node.js 20+, npm and a signed-in Antigravity CLI. Check `node -v` and `agy --version` first. The five-region layout on macOS and Linux requires tmux 3.2+ (see Terminal modes).

Extract the GitHub ZIP or clone the repository. Open a terminal in the directory containing `package.json` and follow the instructions for your platform.

### macOS / Linux · Zsh or Bash

```sh
npm pack
npm install -g --prefix "$HOME/.local" ./agy-deck-0.5.0.tgz
"$HOME/.local/bin/agy-deck" install-shell
```

If npm reported `EACCES: permission denied, mkdir '/usr/local/lib/node_modules/agy-deck'` and `agy-deck-0.5.0.tgz` is already in this directory, start at the second line. The user prefix applies only to this installation. No `sudo` is required.

### Windows · PowerShell in Windows Terminal

```powershell
npm.cmd pack
npm.cmd install -g --prefix "$env:APPDATA\npm" .\agy-deck-0.5.0.tgz
$env:AGY_DECK_SHELL_RC = $PROFILE
& "$env:APPDATA\npm\agy-deck.cmd" install-shell
```

Windows PowerShell 5.1 and PowerShell 7 use separate profiles. Install from the version you normally use.

### Verify

Open a new terminal using the same shell and run `agy`. Expect five regions with tmux or two panes in Windows Terminal. Use `agy -c` to continue a conversation or `agy --raw` for the native CLI. `agy --version` reports the native version.

`install-shell` registers an `agy` function in the shell profile. If the native CLI still opens, check for a function with `type agy` in Zsh or Bash, or `Get-Command agy` in PowerShell. If `agy-deck` is outside your `PATH`, use the full path in the last installation command with `--version`, `doctor` or `language en` in place of `install-shell`. Plugin and global status line warnings from `doctor` are expected with the shell-only setup.

```sh
agy
agy -c --model MODEL
agy -r CONVERSATION_ID
agy -i "Review the current diff" --sandbox
```

## Terminal modes

| Environment | Command | Layout |
| --- | --- | --- |
| macOS or Linux with tmux 3.2+ | `agy` | Five regions in one terminal, minimum 60 columns × 20 rows |
| macOS or Linux | `agy-deck --split --backend tmux` | Two tmux panes |
| iTerm2 on macOS or WezTerm on macOS/Linux | `agy-deck --backend iterm2` or `agy-deck --backend wezterm` | Two terminal panes |
| Windows Terminal with `wt.exe` and `agy.exe` | `agy` | Native CLI on the left, sidebar on the right |
| Any terminal | `agy-deck --backend standalone` | Prints two commands to run in separate panes |

Install tmux with `brew install tmux` on macOS, `sudo apt install tmux` on Debian/Ubuntu or `sudo dnf install tmux` on Fedora. On Windows, the five-region layout requires WSL with Node.js, `agy` and tmux installed inside the Linux distribution.

`agy-deck --acp` uses a separate single-terminal interface and requires `agy acp --stdio`. Its commands and input handling can differ from the native CLI.

## Controls

In the five-region layout, the left column contains conversation history, the prompt and usage. The right column contains files, Git changes, bookmarks and scripts above session activity, steps, Swarm and conversation history.

| Input | Action in the five-region layout |
| --- | --- |
| Mouse wheel over the conversation | Scroll through previous output |
| `F3` or `Ctrl+]` | Cycle between the prompt and the two sidebar panels |
| `↑` / `↓`, `←` / `→` | Move the selection or change tabs in the sidebar |
| `Enter` in Files | Open a directory or insert a file path into the prompt |
| `Ctrl+G` in Files | Choose `1` for a new session in the directory, `2` to prepare `/add-dir` or `3` to browse only |
| Typing or pasting in the sidebar | Return to the prompt and insert the text |
| `F4` | Open settings, including language and theme |

In split mode, focus the sidebar before using `1`–`4` to select a tab or `Ctrl+G` for directory actions. In Windows Terminal, use `Alt+←` / `Alt+→` to switch panes. Windows Terminal and standalone mode copy paths and commands to the clipboard for pasting into the prompt.

On Linux, clipboard operations require `wl-copy` (Wayland), `xclip` or `xsel` (X11). Conversation history uses `node:sqlite` or the `sqlite3` command when available.

The status line reports context usage (`Ctx`), cache hit rate (`Hit`) and tokens per second (`TPS`) when available. `5h` and `Wk` show remaining quotas. `1d21h↻` means the quota resets in 1 day and 21 hours. A leading `~` marks an estimate after context compaction.

## Configuration

`agy-deck language zh` selects Chinese (default). `agy-deck language en` selects English. Set a theme with `agy-deck theme nord`.

Settings, bookmarks and session files are stored in `~/.config/agy-deck` on macOS/Linux and `%APPDATA%\agy-deck` on Windows. Set `AGY_CONFIG_DIR` to override this location. Runtime files may contain local paths, commands and conversation summaries.

The default launcher uses per-session settings. The following commands update local files.

| Command | Effect | Undo |
| --- | --- | --- |
| `agy-deck install` | Installs the shell function, copies the plugin and backs up the previous `statusLine` before updating `~/.gemini/antigravity-cli/settings.json` | `agy-deck uninstall` |
| `agy-deck install-shell` | Adds an `agy` function to the Bash, Zsh or PowerShell profile. Use `agy --raw` to bypass it | `agy-deck uninstall-shell` |

## Uninstall

For the installation above, run the commands for your platform and open a new terminal. If you ran `agy-deck install`, replace `uninstall-shell` with `uninstall` to remove the plugin and restore the previous status line. Settings, bookmarks and runtime files remain in the configuration directory.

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

## Development

```sh
npm test
node bin/agy-deck.mjs --demo --snapshot
```

The offline preview uses sample conversation data and reads the current directory for the file tree. The image above uses a sample project.

[MIT License](LICENSE)
