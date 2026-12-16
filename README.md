# Terminus

A terminal for macOS (Electron + xterm.js) built for working with many Claude Code and DevOps sessions at once:
a right-hand session list, user-defined groups, "Claude finished" notifications, per-terminal kube/docker contexts,
a command palette, a built-in browser layer, port forwarding and more.

## Install

Download `Terminus-arm64.zip` from the [latest release](../../releases/latest), unzip it and drag `Terminus.app` to
`~/Applications`. The app is ad-hoc signed, not notarised, so macOS will ask you to approve it the first time
(System Settings → Privacy & Security → Open Anyway).

## Updates

Terminus checks this repository's releases a few times a day and shows an **Update available** card with
**Update now** / **Later**. Nothing is installed without your click. Updates are downloaded over HTTPS from GitHub only,
verified against the published SHA-256 and a code-signature check, and the old app is restored if the swap fails.
Settings → Updates lets you check by hand or turn the check off.

## Build

```sh
npm ci
./build.sh          # builds ~/Applications/Terminus.app
```

Every push to `main` is built by GitHub Actions and published as a release (`.github/workflows/release.yml`).

## Security notes

* Secrets you add to a terminal are kept in memory only and written to a one-off `0600` temp file only when you copy them.
* Only the repository owner can push; releases are produced by the workflow, not uploaded by hand.
* Report a vulnerability privately through the repository's Security tab.
