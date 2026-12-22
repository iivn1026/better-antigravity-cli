# agy-deck

[简体中文](README_CN.md)

agy-deck is a third-party terminal interface for Antigravity CLI. It runs the native `agy` conversation alongside a project browser and a session panel.

![Framed layout showing a conversation, usage, files and tool activity with sample data](docs/images/framed-en.png)

## Installation

Requires Node.js 20 or later and npm. For interactive sessions, install Antigravity CLI, sign in and check that `agy` is on `PATH`.

Run from the repository root.

```sh
npm pack
npm install -g ./agy-deck-0.5.0.tgz
agy-deck doctor
agy-deck install-shell
agy-deck language en
```

Open a new Zsh, Bash or PowerShell terminal and run `agy`. Use `agy -c` to continue the previous conversation or `agy --raw` to run the native CLI. Piped input, `agy --version` and native subcommands such as `agy login` go directly to Antigravity CLI.

```sh
agy
agy -c --model MODEL
agy -r CONVERSATION_ID
agy -i "Review the current diff" --sandbox
```

`install-shell` adds a function to the shell profile. In Windows Terminal, run it from PowerShell. To select a specific profile, set `$env:AGY_DECK_SHELL_RC = $PROFILE` first. Run `agy-deck uninstall-shell` before removing the package.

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

## Development

```sh
npm test
node bin/agy-deck.mjs --demo --snapshot
```

The offline preview uses sample conversation data and reads the current directory for the file tree. The image above uses a sample project.

[MIT License](LICENSE)
