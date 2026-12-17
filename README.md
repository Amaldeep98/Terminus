# Terminus

A macOS terminal built for working with many Claude Code and DevOps sessions at once.

## Features

- **Session list** on the right, sorted by last activity, with user-defined groups across the top
- **Claude Code awareness**: a notification dot and animated character when Claude finishes, needs you, or sits idle
- **Per-terminal secrets**: add a key and value to a terminal; copying the key hands Claude a temp-file path instead of the value
- **Edited files per terminal**: see what a terminal changed in its git repo and hold `Space` on a file for a GitHub-style diff
- **Isolated kubectl and Docker contexts** per terminal
- **Command palette** (`⌘K`) with a library of DevOps commands and fill-in fields
- **Built-in browser layer** with pinned URLs and switchable profiles (separate logins and cookies)
- **Browser control for coding agents**: run `terminus-browser help` in a Terminus terminal; Claude, Cursor Agent and others can open pages and click, type and scroll in a browser tab while you watch a pointer and a banner (Stop at any time). Terminus can add the browser tools to Claude Code, Cursor Agent and Antigravity for you, and asks the first time one of them runs
- **Login button**: save your sign-in commands (AWS SSO, Pinniped, ...) with nicknames and run them from a dropdown in the top bar, in the background
- **Resume button** for Claude, Cursor Agent and Antigravity sessions, with a setting for the permission mode
- **Per-agent characters** for Claude, Antigravity and Cursor Agent
- **Port forwarding** and automatic detection of listening ports
- **Saved workspaces**, session history and resume on launch
- **Chrome-style tab dragging** between windows
- **Themes** and per-feature toggles in Settings
- **Automatic update check** with an "Update now" prompt

## Requirements

- macOS on Apple silicon

## Installation

1. Download `Terminus-arm64.zip` from the [latest release](https://github.com/Amaldeep98/Terminus/releases/latest).
2. Unzip it and move `Terminus.app` to `~/Applications` (or `/Applications`).
3. Open it. The app is ad-hoc signed and not notarised, so macOS asks for approval on first launch:
   System Settings → Privacy & Security → **Open Anyway**.

## Usage

| Shortcut | Action |
| --- | --- |
| `⌘T` | New terminal |
| `⌘K` | Command palette |
| `⌘J` | Jump to finished Claude sessions |
| `⌘,` | Settings |

Right-click a terminal in the session list for rename, move, split, character and other options.

## Updates

Terminus checks this repository's releases in the background and shows an **Update available** card with
**Update now** and **Later**. Updates can also be checked from Settings → Updates, where the automatic check can be turned off.

## Development

Requirements: Node.js 22 or newer and the Xcode command line tools.

```sh
git clone https://github.com/Amaldeep98/Terminus.git
cd Terminus
npm ci
npm start          # run from source
./build.sh         # build ~/Applications/Terminus.app
```

Every push to `main` is built by GitHub Actions and published as a release.

## Built with

Electron, xterm.js and node-pty, with a plain HTML/CSS/JS renderer.
