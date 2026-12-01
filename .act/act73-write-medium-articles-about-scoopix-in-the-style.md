Write Medium articles about scoopix, in the style of the skills CLI guide
Not to implement yet: this records the idea.

User request (verbatim, 2026-12-01):
> we need medium articles like this about scoopix https://medium.com/@jacklandrin/skills-cli-guide-using-npx-skills-to-supercharge-your-ai-agents-38ddf3f0a826

Reference: https://medium.com/@jacklandrin/skills-cli-guide-using-npx-skills-to-supercharge-your-ai-agents-38ddf3f0a826
"Skills-CLI Guide: Using npx skills to Supercharge Your AI Agents 🚀" by Bo Liu, Mar 14, 2026, "2 min read". Medium refused the agent's fetch (HTTP 403); the user pasted the text, and this summary comes from it.

Structure and style to copy:
- Title: "<Tool> Guide: Using <command> to <benefit> <emoji>". Short: about 500 words, a 2-minute read.
- Intro: the shift it enables ("a new way to extend AI agents"), then the one command right away (`npx skills add <owner/repo>`), then one image.
- "What is <tool>?": the system in 3 numbered parts (catalog website, CLI, local folder), each with its URL and 3-4 short bullets.
- "Installing the CLI": the command plus a "Why this design?" list of 4 short benefits.
- One section per task (find, add, add one item from a repo, list, remove). Each has a single code block, a real example, and a "What this does / What happens" list of 3-4 bullets. No long paragraphs.
- Closing: a "works across many tools" section (install once, use everywhere, share in Git, reuse across projects).
- Plain words, short sentences, bullets everywhere, little prose between commands.

Mapped to scoopix (first article):
- Title idea: "Scoopix Guide: Using scoopix install to Get Scoop-Style Installs on Linux, Synology and WSL 🚀".
- 3 parts: buckets (JSON catalogs, the main bucket on GitHub), the scoopix CLI (Deno, one file), the ~/.scoopix layout (apps/<name>/<version>, current, bin shims, no root).
- Tasks: install (bucket app, `./tool.rs`, URL), search/available, list (`--all`, `--full`), upgrade, uninstall (the `hash -r` note), bucket add/fetch, plus `bucket autoupdate` for maintainers.
- Closing: one tool across Linux, Synology/Entware, WSL and Windows; the same buckets everywhere; installs live in your home folder.

Candidate articles (each one focused, with copy-paste commands and real output):
- Scoopix guide: Scoop-style user-space installs on Linux, Synology and WSL (install, buckets, shims in ~/.scoopix/bin, no root).
- Install a single Rust or Deno script as a command: `scoopix install ./tool.rs`, versions from git and a hash, --live upgrades, rbang //DEPS scripts.
- rsync with a matching ssh on Windows, self-contained: main/rsync (MSYS2 rsync + ssh-msys), why Windows OpenSSH breaks rsync.
- Keep a bucket current with one daily command: `scoopix bucket autoupdate` (version discovery, url checks, sha256 refresh, per-app commits).
- From script to desktop app on Windows: rbang //ICON, the Start menu entry, autostart, and the windowless <app>w.exe twin (console vs GUI subsystem).

Before publishing: run every command on a fresh HOME, use screenshots without personal data (or with approved blurring, as for ownurls), link the GitHub repo and README, and check the README covers what the articles promise.
