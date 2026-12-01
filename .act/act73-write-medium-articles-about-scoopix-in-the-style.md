Write Medium articles about scoopix, in the style of the skills CLI guide
Not to implement yet: this records the idea.

User request (verbatim, 2026-12-01):
> we need medium articles like this about scoopix https://medium.com/@jacklandrin/skills-cli-guide-using-npx-skills-to-supercharge-your-ai-agents-38ddf3f0a826

Reference: "Skills CLI Guide: Using npx skills to Supercharge Your AI Agents" (jacklandrin, Medium). The article could not be fetched by the agent (Medium answered HTTP 403), so its structure and style were not checked. Read it in a browser before writing, and note what to copy (title pattern, section order, command-to-prose ratio, visuals, length, ending).

From the title alone: a practical "<tool> guide: using <command> to <benefit>" piece, centred on one command and on what it does for the reader.

Candidate articles (each one focused, with copy-paste commands and real output):
- Scoopix guide: Scoop-style user-space installs on Linux, Synology and WSL (install, buckets, shims in ~/.scoopix/bin, no root).
- Install a single Rust or Deno script as a command: `scoopix install ./tool.rs`, versions from git and a hash, --live upgrades, rbang //DEPS scripts.
- rsync with a matching ssh on Windows, self-contained: main/rsync (MSYS2 rsync + ssh-msys), why Windows OpenSSH breaks rsync.
- Keep a bucket current with one daily command: `scoopix bucket autoupdate` (version discovery, url checks, sha256 refresh, per-app commits).
- From script to desktop app on Windows: rbang //ICON, the Start menu entry, autostart, and the windowless <app>w.exe twin (console vs GUI subsystem).

Before publishing: run every command on a fresh HOME, use screenshots without personal data (or with approved blurring, as for ownurls), link the GitHub repo and README, and check the README covers what the articles promise.
