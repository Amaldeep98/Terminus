<p align="center">
  <img src="assets/icon-classic.png" width="112" alt="Terminus icon">
</p>

<h1 align="center">Terminus</h1>

<p align="center">
  A macOS terminal for people who run many AI coding agents and DevOps sessions at the same time.<br>
  See at a glance which session is working, finished or waiting for you, and let your agents use a browser you can watch.
</p>

<p align="center">
  <img src="docs/images/overview.png" alt="Terminus main window: sessions on the right, each with its own animated character" width="900">
</p>

---

## Contents

- [Why Terminus](#why-terminus)
- [Features](#features)
- [Installation](#installation)
- [Usage](#usage)
- [Security and privacy](#security-and-privacy)
- [Updates](#updates)
- [Development](#development)

## Why Terminus

Running five coding agents in five tabs means constantly checking which one is done, which one is stuck and which one
died when you restarted the app. Terminus keeps every session in one list, tells you what each one is doing, brings
sessions back after a restart, and gives your agents tools that normal terminals do not have.

## Features

### Know what every session is doing

**Session list and groups**
Every terminal appears in a list on the right, sorted by last activity, with groups you define across the top. Drag a
session between groups or between windows, rename it with `⌘R` or a double-click, and split the view side by side or stacked.
*Benefit: dozens of terminals stay organised, and the one you need is always one click away.*

**Animated characters for each agent**
Each session gets its own pixel character. Claude Code sessions get one of 100 random characters that stays the same
across restarts. Antigravity is an astronaut and Cursor Agent is a cube robot. A character works while its agent works,
cheers when it finishes, and shows x x eyes and stops moving when the agent has ended.
*Benefit: you read the state of ten sessions in one glance, without opening any of them.*

**Finished and needs-you notifications**
A dot appears when an agent finishes or needs your input, including very short replies. `⌘J` jumps to the next finished session.
*Benefit: you stop polling terminals and go straight to the ones that need you.*

**Edited files per terminal**
The Files panel lists what a terminal changed in its git repository, with added and removed line counts. Hover a file and hold `Space`
for a GitHub-style diff.
*Benefit: review what an agent touched without leaving the terminal or running `git diff`.*

### Never lose a session

**Resume button**
When an agent has stopped (you quit the app, installed an update, or it timed out), a **Resume** button appears at the top right of that
terminal. It runs the right resume command for that exact session, for Claude Code, Cursor Agent and Antigravity.
In Settings you choose whether it resumes normally, always with `--dangerously-skip-permissions`, or the same way the session was started.
The arrow next to the button lets you pick either mode for a single resume.
*Benefit: a restart costs you one click per session instead of rebuilding your context by hand.*

**Reconnect dropped SSH sessions**
If an SSH connection drops (Wi-Fi change, sleep, a server restart), a **Reconnect** button appears at the top right of that terminal, showing the server and the folder you were in. One click logs in again with the same options and lands in that folder. If Claude Code was running on the server, a **Resume Claude** button follows once you are back, and it runs `claude --continue` there. The same button comes back if you quit or kill Terminus while connected: after reopening, that terminal offers to reconnect to the server and folder it was in. To learn the remote folder, Terminus types one short line into the remote bash or zsh shell at its first prompt; this can be switched off in Settings → Sessions. Prompts that end in symbols like `❯` or `➜` are recognised too. If the folder still could not be learned but Claude was running, the reconnect goes to the folder of the server's most recently used Claude session, so Resume Claude continues the right one.
*Benefit: a network blip no longer means retyping the host, the `cd` and the resume command.*

**Browse and edit files on a server**
While a terminal is logged in over SSH, the Files panel lists that server's folders and follows the terminal as you `cd`. Click a file to open it in a pop-up over the terminal; text files can be edited and saved back (⌘S). **Expand** moves the file into a pane beside the terminal, and images open as pictures. If the file changed on the server since you opened it, Terminus asks before overwriting. This reads files over a second, background SSH connection, so it needs key-based login (an ssh key or ssh-agent); password-only servers cannot be browsed.

**Browser tools on servers**
Settings → Browser profiles → **Servers (SSH)** lists every server your open terminals are logged in to, with an Install button for each (and a prompt the first time Claude starts on a server). Install copies the small `terminus-browser` command to the server and adds it to Claude Code there, so Claude on the server can drive a browser tab on your Mac while you watch. While you stay logged in, a private connection carries the requests back to your Mac; it closes when you leave the server. Needs key-based login and Node.js on the server. Programs on the server running as your user could use that connection while it is open, so Remove undoes everything.

**Preview: pictures from Claude, in a pop-up**
Claude Code cannot show images in a terminal. Every terminal row has a **picture button** (it shows a number when pictures are waiting; the old move button is gone, use right-click → Move to Group / Window). Claude shows you a picture by running `terminus-browser preview <file>` (or the `terminus_preview` tool), and browser screenshots it takes are added too. The pop-up opens by itself when a picture arrives in the terminal you are looking at, and lists earlier ones. Click a picture to enlarge it; **Use in chat** puts its file path into the prompt so you can send it with your next message, **Copy** copies the picture, and **⧉ Expand** moves the whole panel beside the terminal. Pictures are checked (PNG, JPEG, GIF, WebP, up to 10 MB), stored under `~/.terminus/previews` and removed after 14 days or when the terminal is closed. Install puts a `terminus-preview` skill next to the browser tools (Settings → Browser profiles: Claude Code on this Mac, and each server under Servers (SSH)), so "preview it" just works, on this Mac and over SSH. Servers that have an older copy show an **Update** button.
*Benefit: you can finally see what Claude made, without leaving the terminal.*

**Paste and drop pictures into a terminal on a server**
⌘V with a picture on the clipboard (and no text), or dropping a file on a terminal, sends it to the server over your ssh login (`~/.terminus-remote/pasted`, mode 600, removed after 2 days) and types its path into the prompt, which Claude Code reads as an attachment. On this Mac it types the file path of a saved copy. Pictures from the Preview panel are sent the same way with **Use in chat**.
*Benefit: attach screenshots to a Claude session running on a server, which a normal paste cannot do.*

**Helpers (subagents) under the terminal**
When Claude Code starts helpers in a terminal, including background ones, the terminal grows in the list and shows each helper under it with its own character, a short description and a bar. The bar is real progress when the helper keeps a to-do list, and a moving bar while it works otherwise. Hover a helper to see its type and model, how long it has run, how many tool calls it made, what it is doing now, and its to-do list. Finished helpers stay for a few seconds and then disappear. This reads the helper files Claude Code writes under `~/.claude/projects` on your Mac; helpers of Claude running on a server are not shown yet.

**Claude on a server**
The character and the working/finished status follow Claude Code running on a server too, including servers whose Claude shows a half-circle spinner instead of dots.

**Resume on launch, saved workspaces and history**
Terminus offers to restore your previous windows, groups and folders when it starts. Older sessions stay in Settings, and you can save
named workspaces.
*Benefit: your working setup survives updates and restarts.*

**Auto-stop for idle Claude sessions**
Optionally sends Ctrl+C to Claude sessions that have been idle for a time you choose.
*Benefit: forgotten sessions do not keep running.*

### A browser your agents can use while you watch

<p align="center">
  <img src="docs/images/browser-agent.png" alt="A browser tab split beside a terminal while an agent fills in a form" width="900">
</p>

**Built-in browser with profiles and pinned URLs**
Open a browser tab next to your terminals, pin the sites you use all day, and keep separate logins and cookies in named profiles such as
Work and Personal. The browser has its own storage and does not use your Chrome profile.
*Benefit: dashboards sit beside the terminal that deploys them, without switching apps.*

**Split a browser beside a terminal**
With a browser open, the split buttons put it next to the terminal you were just using.
*Benefit: docs or a dashboard stay visible while you type.*

**Browser control for coding agents**
Claude Code, Cursor Agent and Antigravity can open pages, read them, and click, type, press keys and scroll in a browser tab. You see an
orange pointer move to each element, a highlight on what it touches, and a banner on the tab with a **Stop** button.
Agents only control tabs they open themselves, or tabs you share with the robot button, and they use a separate "Agent" profile unless
you choose another in Settings.
*Benefit: agents can test your web app or fill in a form, and you can see and interrupt every step.*

**The browser opens beside the terminal**
When an agent opens a page, the window splits automatically: the terminal stays on the left and the browser appears on the right, and your keyboard stays in the terminal. This can be switched off in Settings → Browser profiles.
*Benefit: you watch the agent work without switching views.*

**One-click install into your agents**
Settings → Browser profiles lists Claude Code, Cursor Agent and Antigravity. Press Install and Terminus adds one entry, `terminus-browser`,
to that agent's settings. The first time an agent runs in a terminal without it, Terminus asks if you want it installed.
*Benefit: you can say "use the Terminus browser" and the agent knows how.*

### Notes beside your work

**A note for every terminal**
Click the note button on a session row to open a small note window, and write anything about that terminal. Click back on the terminal and the note tucks into its button, which stays highlighted while a note exists. Open it again to carry on, or expand it into a pane beside the terminal. Closing it never deletes it; only the delete button does. Notes are saved with your session and survive restarts.
*Benefit: commands to remember, ticket numbers and to-dos stay with the terminal they belong to.*

### Sign in faster

**Login button**
The ID badge icon next to the globe opens a list of your saved logins by nickname, for example your AWS SSO or Pinniped login. Pick one and it
runs in the background. A small panel shows the output and lets you type if it asks for a code. The button turns green or red when it finishes.
Add your logins in Settings → Logins; a shortcut from your shell setup works as the command too.
*Benefit: the daily login routine is two clicks, and you never open a terminal for it.*

**Per-terminal secrets**
Add a key and value to a terminal. Clicking the key copies a short note and the path of a temporary file holding the value, never the value
itself, so you can paste it to an agent without exposing the secret. Values live in memory only and the files are removed when you close the
terminal or quit. On a terminal that is logged in to a server over SSH, copying a key also creates that file **on the server** (mode 600, in
`~/.terminus-remote/secrets`, over your own ssh login), so the path you paste actually exists where the agent runs. It is removed when you delete the key or close the terminal (a leftover from a dropped connection is cleaned up on the next write after a day).
*Benefit: agents can use a secret without it appearing in a chat, on this Mac or on a server.*

### Built for DevOps

**Isolated kubectl and Docker contexts**
Each terminal keeps its own kubectl context and Docker configuration, shown on the session row with a clear marker for production.
*Benefit: switching a context in one terminal never changes another.*

**Command palette**
`⌘K` opens a library of DevOps commands with fill-in fields, which you can extend.
*Benefit: long commands become a few keystrokes.*

**Port forwarding**
Listening ports are detected automatically and you can forward more with one click.
*Benefit: local servers and remote services are one click away.*

### Make it yours

**Themes and feature toggles**
Pick a theme, font and size, and turn individual features on or off in Settings.

**Automatic updates**
Terminus checks the project's releases in the background and offers **Update now** or **Later**.

<p align="center">
  <img src="docs/images/settings-browser.png" alt="Settings page for browser profiles and agent control" width="760">
</p>

## Installation

Requires macOS on Apple silicon.

**One command.** Run this in a terminal. It downloads the latest release, checks its checksum, installs it to `~/Applications` and opens it. Because it is downloaded from the terminal, macOS shows no approval prompt.

```bash
curl -fsSL https://raw.githubusercontent.com/Amaldeep98/Terminus/main/install.sh | bash
```

**Or by hand:**

1. Download `Terminus-arm64.zip` from the [latest release](https://github.com/Amaldeep98/Terminus/releases/latest).
2. Unzip it and move `Terminus.app` to `~/Applications` (or `/Applications`).
3. Open it. The app is ad-hoc signed and not notarised, so macOS asks for approval on first launch:
   System Settings → Privacy & Security → **Open Anyway**.

## Usage

| Shortcut | Action |
| --- | --- |
| `⌘T` | New terminal |
| `⌘K` | Command palette |
| `⌘J` | Jump to a finished session |
| `⌘R` | Rename the session |
| `⌘D` | Split side by side |
| `⌘,` | Settings |

Right-click a session in the list for rename, move, split, character and other options. Hold `Space` over a file in the Files panel to preview it.

Inside any Terminus terminal, `terminus-browser help` lists the browser commands an agent can use.

Type `termctl` in any terminal. It asks **Kubernetes** or **AWS** (`termctl k8s` or `termctl aws` go straight in). Keys: ↑↓ move, → open, ← back, Enter open, `a` actions, `d` details, `r` refresh, `R` back to the region list (AWS), `q` quit.

- **Kubernetes** (needs `kubectl`): contexts → namespaces → resource kinds → resources. Pick a resource to describe it, view YAML, read or follow logs, exec into a pod's shell (it asks which container when there are several) or port-forward. Exec, logs and port-forward are offered only for the kinds they work on. Inside Terminus it uses that terminal's isolated kubeconfig; from another terminal it uses the normal `KUBECONFIG`.
- **AWS** (needs the `aws` CLI): the accounts (profiles) set up on the machine → region (starts on the profile's default) → service. If an SSO login has expired it offers to run `aws sso login` (key `l`). Services: **EC2** (instances with details table, start, stop, reboot, connect through SSM Session Manager when the `session-manager-plugin` is installed; volumes; Elastic IPs), **VPC** (subnets, security groups with their rules, route tables with routes, internet and NAT gateways, network ACLs, endpoints, instances), **load balancers** (listeners and rules, target groups with healthy counts, each target's health), **S3** (buckets, folders, object details, presigned links), **RDS** (databases: start, stop, reboot; clusters), **ECS** (clusters, services with redeploy and desired count, tasks), **EKS** (clusters, node groups, add-ons, and add a cluster to your kubeconfig), **ECR** (repositories, images), **Lambda** (details, logs, invoke), **DynamoDB** (tables, first 25 items), **SQS** (queues with message counts), **SNS** (topics, subscriptions), **CloudFront** (distributions, invalidations, invalidate cache paths), **IAM** (users, roles with trust policy, groups, customer-managed policies; read-only), **CloudWatch Logs** (tail, follow) and **Route 53** (zones, records), **Secrets Manager** and **SSM Parameter Store** (read, change, create; see below). Details open as a Field | Value table.
- Changes are limited to start, stop, reboot, ECS redeploy/scale, Lambda invoke, CloudFront invalidation and adding an EKS cluster to your kubeconfig. Each shows the exact command first and runs only after you type `y`. Saving or creating a secret or parameter also needs `y`. There is no terminate or delete in termctl. Only profile names and non-secret settings from `~/.aws/config` are read; `~/.aws/credentials` is never opened.
- **Secrets and parameters:** show a value, list the keys of a JSON value (masked) and show or change one key, edit the whole value in your editor (`EDITOR`, else `nano`), replace it by typing (hidden), or create a new one. Values are shown only inside the full-screen view, so they don't stay in the scrollback. They are never put on a command line: the editor and the `aws` CLI get them through temporary files only you can read, removed right after. If someone else changed the value after you opened it, nothing is saved. A `SecureString` keeps its own KMS key.
- While another command runs (exec, logs, port-forward, an SSM session), Ctrl-C belongs to that command; any key afterwards returns to the list.

On launch, Terminus installs the command in `~/.local/bin` (it runs with the app's own Node, so no Node.js install is needed on this Mac) and adds that directory to `.zshrc` (and `.bashrc` if you have one). For SSH servers, open Settings → Browser profiles → Servers (SSH) and choose **Install termctl**; the server needs Node.js, the SSH session needs key-based login, and `kubectl` / `aws` must be installed there for their half.

## Security and privacy

- Secrets are kept in memory only. Temporary files are created with owner-only permissions and removed on close, quit and next launch.
- Preview pictures arrive over the same private socket, are checked by their real bytes and size, and are stored with owner-only permissions. Files you paste or drop into a server terminal go only to that server, over your own ssh login.
- Browser control uses a private socket and a random token that only your user account can read, and it can be turned off in Settings.
- Installing the browser tools into an agent adds one entry and leaves the rest of that agent's settings untouched, with a backup of the original file.
- Updates are downloaded over HTTPS from this repository only, checked against a SHA-256 hash and a code signature check before they replace the app.
- Git diffs run with external diff tools and filters disabled, so a repository cannot run programs through its own configuration.

## Updates

Terminus shows an **Update available** card with **Update now** and **Later**. You can also check from Settings → Updates, where the automatic check can be turned off.

## Development

Requirements: Node.js 22 or newer and the Xcode command line tools.

```sh
git clone https://github.com/Amaldeep98/Terminus.git
cd Terminus
npm ci
npm start          # run from source
./build.sh         # build ~/Applications/Terminus.app
```

Every push to `main` is built by GitHub Actions and published as a release, but only after it passes these checks. Each is its own job, and **any finding of any severity fails the run**:

| Job | What it looks at |
|---|---|
| Gitleaks | secrets in the code and its whole git history |
| OSV-Scanner | known-vulnerable and malicious packages in `package-lock.json` |
| Trivy | vulnerabilities (including build tools), configuration files, secrets |
| Malware scan (source and packages) | ClamAV over the source, installed packages and the Electron runtime |
| Malware scan (built app) | ClamAV over the exact file that will be released |

The scanners are pinned to a version and checked against a SHA-256 sum before they run. Only the final publish job can write releases.

`package.json` overrides `node-gyp` to 13, because the version `@electron/rebuild` asks for depends on a `tar` release with high-severity advisories.

## Built with

Electron, xterm.js and node-pty, with a plain HTML/CSS/JS renderer.
