# Scoopix - bucket-driven installs for tools, artifacts, and source builds

**Scoopix** is a small package installer for command-line tools and operational artifacts. It keeps the useful parts of [Scoop](https://scoop.sh/) - buckets, manifests, per-version installs, and shims - but is designed to run from a single Deno script across Linux, Synology NAS, Entware, WSL, Git Bash, and Windows-aware workflows.

## Quick start

1. Install [Deno](https://docs.deno.com/runtime/getting_started/installation/), once:

   ```bash
   curl -fsSL https://deno.land/install.sh | sh     # Linux, macOS, WSL, Synology
   irm https://deno.land/install.ps1 | iex          # Windows PowerShell
   ```

2. Install an app in one line, without installing scoopix itself:

   ```bash
   deno run -A https://github.com/raisercostin/scoopix/raw/refs/heads/main/scoopix.ts install main/micro
   ```

   To keep the `scoopix` command for later installs, upgrades and uninstalls:

   ```bash
   deno install --global -A -f -n scoopix https://github.com/raisercostin/scoopix/raw/refs/heads/main/scoopix.ts
   scoopix install main/micro
   ```

Apps go to `~/.scoopix/apps`, and their commands to `~/.scoopix/bin`. The first install adds that folder to PATH, so open a new terminal afterwards. Nothing needs root or admin rights.

What the `main` bucket installs today (`scoopix list` shows the current list):

| app | what it is | platforms |
| --- | --- | --- |
| `micro` | terminal text editor | Windows, Linux x86_64 / aarch64 / armv7 |
| `fd` | fast, friendly `find` | Linux x86_64 / aarch64 |
| `rsync` | rsync with a matching ssh, self-contained | Windows |
| `simplex` | SimpleX Chat desktop, a private messenger | Windows |
| `ipatool` | download iOS App Store packages (.ipa) | Windows |
| `arangodb` | ArangoDB multi-model database | Windows (Linux: `arangodb312-linux-generic`) |
| `sudo` | UAC elevation from the command line, built from source | Windows |
| `rbang` | run Rust scripts with crate dependencies (jbang for Rust) | Windows, Linux |
| `rtee` | run a command and log its input and output as markdown | Windows, Linux |
| `rhash` | hash sums, built from source | Linux x86_64 |
| `wireguard` | WireGuard tools and the Synology kernel module, built from source | Synology, Linux |

Packages built from source ask for approval first, for example `--approve-rustc-build`.

No bucket entry is needed for:

```bash
scoopix install https://github.com/simplex-chat/simplex-chat/releases/download/v7.1.10/simplex-desktop-windows-x86_64.msi
scoopix install ./tool.rs                        # a single-file Rust script, built with rustc or rbang
scoopix install ./tool.ts                        # a Deno script
```

Everyday commands: `scoopix list`, `scoopix upgrade`, `scoopix uninstall micro`, `scoopix --help`.

The core idea is simple: a bucket is a JSON catalog, each app describes where its artifact or source comes from, and Scoopix installs it into **user space** under `~/.scoopix` instead of mutating system package state. That makes it useful on machines where `apt`, `opkg`, `snap`, Homebrew, or administrative installs are unavailable, too heavy, or too global.

Scoopix has evolved from "Scoop for Synology/Linux" into a more general installer layer:

- It can install downloaded binaries, extracted application trees, source-built binaries, delegated recipes, system-assisted packages, and metadata-like packages such as shell configuration or future completion targets.
- It separates package identity from upstream version discovery. A manifest can pin a known-good bucket version while `versionsFinder` discovers newer or older upstream versions on demand.
- It supports exact version installs with `app@version` and `--version`, force reinstalls, cached downloads, and local bucket manifest updates when you intentionally want to persist a resolved version.
- It supports direct installs from local single-file Rust sources such as `./sudo.rs` without requiring a bucket entry.
- It separates package identity from command names with `--name`, `--as`, and `--shim-prefix` for collision-safe installs.
- It treats buckets as editable infrastructure. A local bucket can be a project file, a Git repo, or a remote raw JSON file; Scoopix can use the loaded bucket, source discovery, and local Git history as separate version lanes.
- It is intentionally user-local by default, but can run selected system operations when a package explicitly needs them, such as Synology WireGuard installation.

Think of Scoopix less as a distro package manager and more as a portable installer substrate: a way to describe how a tool is obtained, built, exposed on `PATH`, upgraded, pinned, tested, and repeated across constrained machines.

Longer-term, Scoopix should move toward URL-first packages with conventions. A package can be a URL to an archive, a Git repository, or a single source file; Scoopix can infer common builders and metadata when the source carries enough convention, while buckets remain catalogs and override layers. This is similar in spirit to Zig's package model: a package is a URL plus conventional build/metadata files when present. For Scoopix, future conventions might include `scoopix.json`, common files such as `build.zig`, `Cargo.toml`, `deno.json`, `Makefile`, or friendly single-file scripts with detectable versions.

## ✨ Features

- **Bucket system** – JSON manifests define how apps are downloaded, extracted, or built.
- **User-local installs** – binaries go under `~/.scoopix`, isolated from system packages.
- **Cross-platform** – runs on Linux, WSL2, Synology DSM, Entware, and more.
- **Version lanes** – installed, saved, bucket, source-discovered, and git-backed bucket history can be inspected separately.
- **Exact versions** – install or upgrade with `bucket/app@version` or `--version` when a manifest has `versionsFinder`.
- **Direct source installs** – install a local single-file Rust source directly with `scoopix install ./tool.rs`.
- **Source builds via Docker** – if no binary is available, Scoopix can build from source inside a Docker container.
- **Artifact-shaped installs** – packages can preserve extracted trees and expose several command shims from one archive.
- **Synology WireGuard from source** – one command can build the `wg` userspace tool and a Synology WireGuard kernel-module SPK instead of relying on an opaque third-party package.
- **Architecture awareness** – manifests can provide `x86_64`, `aarch64`, `armv7` variants.
- **Cache support** – downloads and Docker builds are cached; can be bypassed with `--ignore-download-cache`, `--ignore-build-cache`, or `--force`.
- **Shims directory (`~/.scoopix/bin`)** – holds app command shims, just like Scoop’s `shims`.
- **Command aliases** – install one package under a different command name with `--as`, or namespace all shims with `--shim-prefix`.
- **Man page support** – installs `man` pages into `~/.scoopix/share/man`.

## Install / Dev Usage

Use `deno install` instead of wrapper scripts. Install Deno first with the official instructions: https://docs.deno.com/runtime/getting_started/installation/. On Unix-like systems, the quick installer is `curl -fsSL https://deno.land/install.sh | sh`.

Source: https://github.com/raisercostin/scoopix/blob/main/scoopix.ts

- Public one-shot:

  ```bash
  deno run --allow-all https://github.com/raisercostin/scoopix/raw/refs/heads/main/scoopix.ts --version
  ```

- Public install:

  ```bash
  deno install --global --allow-all --force --name=scoopix https://github.com/raisercostin/scoopix/raw/refs/heads/main/scoopix.ts
  scoopix --version
  ```

- Dev install:

  ```bash
  deno install --global --allow-all --force --name=scoopix $PWD/scoopix.ts
  scoopix --version
  ```

- Dev local:

  ```bash
  deno run --allow-all scoopix.ts --version
  ```

- Suggested development bucket:

  ```bash
  scoopix bucket add ./scoopix-main.json dev
  ```

After installing, check the bundled bucket:

```bash
scoopix list
main/fd - A simple, fast and user-friendly alternative to 'find'
main/rhash - Utility for computing and verifying hash sums
main/micro - A terminal-based text editor that feels like a modern IDE
main/arangodb - ArangoDB - a multi-model database
main/wireguard - WireGuard userspace tools and Synology kernel module
```

## 🛠 Usage

```bash
scoopix
Usage:   scoopix
Version: 0.1.0

Description:

  Scoop like installer for Linux - user space, buckets, user light contributions

Options:

  -h, --help     - Show this help.
  -V, --version  - Show the version number for this program.
  -v, --verbose  - Increase verbosity
  -q, --quiet    - Decrease verbosity

Commands:

  autotest              - Run built-in tests
  install      <app>    - Install an app from all buckets
  upgrade      [app]    - Upgrade one installed app, or all installed apps
  reinstall    <app>    - Reinstall the current app version or source identity
  downgrade    <app>    - Install an explicit older app version
  switch       <app>    - Switch current symlink to an already installed version
  cleanup      <app>    - Remove old installed versions while keeping current
  pin          <app>    - Pin current or explicit app version
  unpin        <app>    - Remove app pin
  fetch        [target] - Fetch configured bucket metadata without changing installed apps
  update       [target] - Compatibility alias for fetch
  uninstall    <app>    - Uninstall an app
  config                - Configure Scoopix
  bucket                - Manage buckets
  list                  - List installed apps; use --all for bucket catalog apps
  search                - Search configured bucket catalog apps
  available             - List available bucket catalog apps, optionally filtered
  installed             - List installed apps
  versions     <app>    - List installed, saved, bucket, and source versions
  checkver     <app>    - Check whether an app manifest is current
  system-info           - Show system architecture and distribution
```

Expose installed app commands such as `micro` on `PATH`:

```bash
scoopix config path
```

On Windows, this configures detected shell startup files and the Windows user `PATH` for future terminals. To change only shell startup files:

```powershell
scoopix config path --shell-only
```

The current terminal process is not changed by a completed child process. `config path` prints a shell-specific activation command, or open a new terminal after running it.

Remove Scoopix app commands from `PATH`:

```bash
scoopix config path --remove
```

### Example: Install `micro` editor on Synology/Entware

The default `main` bucket is configured automatically on first `list`, `install`, or package script run.
To override it manually:

```bash
$ scoopix bucket add https://github.com/raisercostin/scoopix/raw/refs/heads/main/scoopix-main.json main
Added bucket 'main' -> https://github.com/raisercostin/scoopix/raw/refs/heads/main/scoopix-main.json
```

Install micro:

```bash
scoopix install main/micro
```

Run it:

```bash
micro
```

### Avoid command-name collisions

Use `--as` when a package command would collide with an existing utility. On Windows, if the package binary is `.exe`, Scoopix keeps the installed shim executable-friendly, so this installs `sudo2.exe` and `sudo2` works from Git Bash:

```bash
scoopix install main/sudo --as sudo2 --approve-rustc-build
sudo2 --help
```

Use `--shim-prefix` when a package exposes several commands and you want all shims namespaced:

```bash
scoopix install main/arangodb --shim-prefix arango-
```

After uninstalling a command, Bash can keep a stale command-path cache for the current terminal. If it still tries a removed `~/.scoopix/bin/...` path, run:

```bash
hash -r
```

What happens when a command name is already on PATH outside `~/.scoopix/bin` is set with `--on-collision`, or for every install with `SCOOPIX_ON_COLLISION`:

| policy | effect |
| --- | --- |
| `warn` (default) | install, and note the other command |
| `fail` | refuse the install; rename with `--as` or `--shim-prefix`, or allow with `--on-collision warn` |
| `alias` | install only with `--alias <name>`: both names are installed, and the alias always runs the scoopix one |

```bash
scoopix install main/sudo --on-collision fail                 # stops if another sudo is on PATH
scoopix install main/sudo --on-collision alias --alias sudo2  # sudo and sudo2
```

An alias is recorded and kept on upgrade and reinstall, and uninstall removes it. The alias itself must not be on PATH already. `--alias` also works without the policy.

`install` also notes other commands with the same name on PATH. If the scoopix one comes first, Bash may still run the other one from its cache until you run `hash -r`. If the other one comes first on PATH, it wins until you move `~/.scoopix/bin` earlier.

### Start menu entry and autostart

Both are per user and need no admin rights, no registry and no service.

- **Start menu entry:** on Windows, `install` creates one by default for desktop apps, meaning apps whose exe has an embedded icon (an rbang script with `//ICON`, or a GUI app). Command line tools get none. `install --no-shortcut` skips it and `install --shortcut` forces it; both choices are remembered.
- **Autostart:** never on by default. For a desktop app, `install` ends with the command to turn it on, and `install --autostart` turns it on directly.

`install` lists the entries it creates, the same way `uninstall` lists what it removes. A reinstall brings back the entries you had: `--remove` turns an entry off for good, and a default shortcut stays off after that.

```bash
scoopix shortcut ownurls                 # Start menu entry (search, pin to Start or taskbar)
scoopix shortcut ownurls --remove        # remove it and don't recreate it on reinstall
scoopix autostart ownurls                # start at login
scoopix autostart ownurls --args "serve" # with arguments
scoopix autostart ownurls --remove       # stop it; also: Task Manager > Startup apps
scoopix shortcut                         # list the entries (autostart likewise)
```

On Windows each one is a single `.lnk` file:

- the Start menu entry is in `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Scoopix Apps\`;
- autostart is `<app> (scoopix).lnk` in the user's Startup folder, which starts the app minimized so a console app doesn't flash a window at login.

Both point at `apps/<app>/current/bin/`, so they keep working after `upgrade` and `switch`, and they show the exe's own icon. For a console program (one that prints a log, like `ownurls`), scoopix writes a twin `<app>w.exe` next to it, marked as a GUI program, as `javaw` is for `java`. The entries start the twin, so no console window opens from the Start menu or at login. The command on PATH stays the console exe, so the terminal still shows the output; the twin is on PATH as `<app>w` (`ownurlsw`), so it can be started from a terminal or another script without a console window. A Rust script built with rbang gets one from an `//ICON` directive (inline SVG or a file). `--command <name>` picks another command from the app's `bin`.

On Linux the same commands write XDG files: `~/.local/share/applications/scoopix-<app>.desktop` and `~/.config/autostart/scoopix-<app>.desktop`.

### Direct Installs

Apps installed without a bucket, from a local source file or from a URL, are owned by `direct/<name>`, for example `direct/rbang`. Bucket installs are owned by their bucket, such as `main/sudo`. `scoopix list` shows the source file or URL of each installed app. The older owner names `local/<name>` and `source/<name>` are still accepted in commands and are rewritten to `direct/<name>` automatically. The bucket names `direct`, `local`, and `source` are reserved.

### Windows .msi packages

```bash
scoopix install main/simplex   # bucket entry: pinned sha256, upgrades find new releases
scoopix install https://github.com/simplex-chat/simplex-chat/releases/download/v7.1.7/simplex-desktop-windows-x86_64.msi
scoopix install ./some-app.msi --name some-app
```

Like Scoop, scoopix never runs the installer. `msiexec /a` (an administrative install) only copies the files out of the package into `apps/<name>/<version>/bin`. Nothing is registered in Windows: no Programs and Features entry, no registry keys, no admin rights. `scoopix uninstall` just removes the folder, the shim and the Start menu entry. App data such as `%APPDATA%\<App>` is left alone.

For a bare `.msi` url or file, scoopix guesses what a manifest would say:
- the name is the MSI ProductName (`SimpleX` -> `simplex`), or `--name`;
- the version is the ProductVersion, else the version in the url;
- the program is the shallowest `.exe` that is not an uninstaller or updater, and its folder becomes `bin`;
- the command is named after the app, and a desktop app gets a Start menu entry that runs the program directly.

The `simplex` command is a launcher (an sh script plus `simplex.cmd`), not a symlink to the exe. Some programs, such as jpackage launchers, look for their files next to the path they were started from. Started through a symlink in `~/.scoopix/bin`, SimpleX failed with `Error opening "...\.scoopix\bin\app\simplex.cfg"`.

The download's sha256 is recorded. A bucket manifest uses `"extract": "msi"` with `extractRoot` and `bin`, like a zip.

Prefer the bucket entry when there is one: the url of a bare `.msi` usually pins a release (`.../v7.1.7/...`), so `scoopix upgrade` downloads that same file again and never finds a newer version.

### Local Deno Scripts

```bash
scoopix install agspace.ts
scoopix install agspace.ts --live # Run the working copy so source edits take effect
```

Without `--live`, the local entrypoint is copied into the versioned installation and the launcher runs that snapshot. With `--live`, the launcher runs the original file. The command name defaults to the source filename without its extension. Snapshot copying currently covers the entrypoint only, not relative imports or adjacent data files.

### Remote Rust Sources

Install a single-file Rust tool without a bucket entry:

```bash
scoopix install https://github.com/raisercostin/scripts/blob/main/jbangfix.rs --approve-rustc-build
jbangfix --version
scoopix upgrade jbangfix --approve-rustc-build
```

GitHub blob URLs and `git+<repo-url>#<ref>:<path.rs>` use the Git source pipeline and Git-derived versions. Raw HTTP(S) `.rs` URLs use a cached source snapshot and `<formal-version>.h<source-hash>` versions. Sources must declare `const VERSION: &str = "...";` and compile as a single file with local Rust 2024. Installed ownership is `direct/<name>`, the same as for local source files; the original URL is retained for subsequent upgrades, including when an upgrade finds the same version. Existing command aliases are preserved.

### Direct Local Rust Installs

Install a local single-file Rust program directly, without adding it to a bucket:

```bash
scoopix install ../scripts/sudo.rs --approve-rustc-build
sudo --version
```

For generic file names or development variants, use `--name` to set the package identity and `--as` to set the command exposed on `PATH`:

```bash
scoopix install ../scripts/sudo.rs --name sudo-dev --as sudo2 --approve-rustc-build
sudo2 --version
```

Direct local Rust installs are normal installs. Scoopix records the original source path in app provenance, copies the current source bytes into `~/.scoopix/cache/direct-sources`, derives the installed version from the source-declared version plus source identity, builds that cached copy, and leaves previous versions under `~/.scoopix/apps/<name>/<version>`.

For local files inside a Git worktree, the version is anchored to the current commit and the exact source snapshot hash:

```text
<formal-version>-<YYYYMMDD>T<HHmmss>.<commit-count>.<branch>.g<commit>.h<source-hash>
```

The time is in UTC. It's the commit time, or the file's modification time when the file has uncommitted or untracked edits, so a later time always means newer code without comparing hashes. Versions from Git sources without a local snapshot omit `.h<source-hash>`.

Rust builds also receive the version as `SCRIPT_VERSION` (read it with `option_env!("SCRIPT_VERSION")`), with the builder added as SemVer build metadata: `<version>+scoopix`. rbang computes the same version and adds `+rbang` (or `+rustc` for its self-build), so the same source shows the same version whichever tool built it, and the part after `+` says which one did. By SemVer rules the `+` part doesn't affect which version is newer.

For local files outside Git, the version uses file mtime plus the exact source snapshot hash:

```text
<formal-version>-<mtime-utc>.h<source-hash>
```

`g...` always means Git commit, and `h...` always means source content hash. Build-specific facts such as build time, builder host, `rustc` version, and cached source path are kept in `scoopix info <name>` provenance instead of the package version.

After editing the source file, refresh the installed package by app identity without repeating the source path:

```bash
scoopix upgrade sudo-dev --approve-rustc-build
sudo2 --version
```

Use `--ignore-build-cache` if you need to rebuild the same source version even when the source hash did not change. In Scoopix, `fetch` refreshes configured bucket metadata, `bucket apply <app> <version>` mutates a local bucket manifest, and `upgrade <name>` makes an installed package current from its known source. Live installs that rebuild automatically when the command is run are planned in [act42](.act/act42-add-live-source-installs-that-rebuild-rust-and-d.md).

Use `--live` to mark a direct local source as intentionally followed by path. It records `source mode: live` in provenance; refresh still happens explicitly through `upgrade <name>`:

```bash
scoopix install --live ../scripts/rtee.rs --name rteel --as rteel --approve-rustc-build
scoopix upgrade rteel --approve-rustc-build
```

### rbang scripts (Rust scripts with crate dependencies)

A Rust script that declares crates or extra inputs in [rbang](https://github.com/raisercostin/rbang) headers (`//DEPS`, `//SOURCES`, `//FILES`, `//COMPILE_OPTIONS`, column 0 in the leading comment block) or starts with `#!/usr/bin/env rbang` is an rbang script. Plain `rustc` can't build it, so Scoopix builds it with rbang (Cargo). Otherwise it installs exactly like any other Rust script: the same `--approve-rustc-build`, `--name`, `--live`, `upgrade` and version folders.

```bash
scoopix install main/rbang --approve-rustc-build              # once; rbang itself is a plain Rust script
scoopix install ./ownurls.rs --approve-rustc-build            # //DEPS anyhow:1 serde:1:derive clap:4:derive ...
ownurls --version                                             # 0.1.0-20261130T164222.25.main.g0660e77.h50f3f99f98d5+scoopix
```

- If rbang isn't installed, the install stops and names the command above.
- The version comes from `rbang info tools`, so it covers every input (script, `//SOURCES`, `//FILES`). For a single-file script it's the same version Scoopix computes for plain Rust scripts.
- The build is `RBANG_BUILDER=scoopix rbang export exe -O <apps>/<name>/<version>/bin/<name>.exe <source>`. Local scripts build from the real file, so `//SOURCES`, `//FILES` and git details resolve. The exe is a copy that rbang doesn't track, so running the script with `rbang` later never rewrites the installed version.
- The first build compiles the script's crates and can take minutes; rbang's cache makes later builds fast and shares them with your own `rbang script.rs` runs.
- `--approve-rustc-build` also covers downloading crates from crates.io and running their build scripts.
- Remote rbang scripts are built from the downloaded file; ones that declare `//SOURCES` or `//FILES` are refused, since only the main file is downloaded.

### Three ways to install and keep an app current

| way | example | who finds new versions | what is verified |
| --- | --- | --- | --- |
| **bucket** | `scoopix install main/simplex --from-bucket`, `upgrade --from-bucket` | the bucket maintainer: `scoopix bucket autoupdate`, run daily, bumps and pins each app | the sha256 pinned in the bucket |
| **bucketless (peer to peer)** | `scoopix install https://github.com/.../v7.1.7/simplex-desktop-windows-x86_64.msi` | each installer: `upgrade` looks up the latest GitHub release and takes the same asset, with the version in its name replaced | nothing pinned: the download's sha256 is recorded per install |
| **bucket plus upstream updates** (the default) | `scoopix install main/simplex`, `scoopix upgrade simplex` | the installer, from the bucket entry's `versionsFinder`, also between maintainer bumps | the pinned sha256 for the bucket's version; a newer version has no pin yet, and its download hash is recorded |

- **Bucket:** someone has to maintain it, but every install of a version is checked against one reviewed hash.
- **Bucketless:** needs no maintenance, because each installer does the update work itself. It works for GitHub release downloads; any other url stays pinned to the file it names.
- **Bucket plus upstream updates:** keeps the bucket's name, install rules and hashes, and gets new releases without waiting for the bucket.

### Upgrade and version selection

Scoopix separates three responsibilities:

- Using apps: `install`, `upgrade`, `reinstall`, `downgrade`, `switch`, `cleanup`, `uninstall`, `pin`, `unpin`, `versions`, and `info`.
- Using buckets: `fetch`, `search`, `available`, `list --all`, `bucket add`, `bucket remove`, and `bucket list`.
- Maintaining buckets: `bucket autoupdate`, `bucket discover`, `bucket apply`, `bucket import`, `bucket ignore`, `bucket test`, `bucket commit`, `bucket push`, `bucket reset`, and `bucket lint`.

Use `list` to show installed apps:

```bash
scoopix list
scoopix installed
```

Each line shows the command name, the package as `<bucket>/<name>:<version>`, and where it came from, prefixed with `live:` for live installs:

```text
rbang   direct/rbang:0.1.0-20261128T185151.h0383176aa940         @ live:D:\work\rbang\rbang.rs
rteel   direct/rteel:0.1.7-20260824T101500.196.main.g2d47908...  @ D:\work\scripts\rtee.rs
sudo    main/sudo:0.1.1-20261101T091200.197.main.gfde4da4        @ https://github.com/raisercostin/scripts.git sudo.rs
```

`list --full` adds each app's description.

Use `list --all`, `search`, or `available` to inspect configured bucket catalog apps:

```bash
scoopix list --all
scoopix search rtee
scoopix available rtee
```

Use `fetch` to refresh configured bucket metadata without changing installed apps:

```bash
scoopix fetch
scoopix bucket fetch dev
```

`upgrade` is the normal user command for making an app current:

```bash
scoopix upgrade micro
```

Use `reinstall` to rebuild or reinstall the current selected version/source identity:

```bash
scoopix reinstall rteel --approve-rustc-build
```

Use `switch` to select an already installed version without downloading/building a new one:

```bash
scoopix switch rteel@0.1.7-20260824T101500.196.main.g2d47908.h037203ec61f6
```

Use `cleanup` to remove old installed version directories while keeping the current version:

```bash
scoopix cleanup rteel
```

Use `pin` to pin the current or explicit version. Pinned apps are skipped by bulk `scoopix upgrade` until `unpin` removes the pin:

```bash
scoopix pin rteel
scoopix unpin rteel
```

By default, Scoopix uses the bucket manifest and, when the manifest has `versionsFinder`, resolves the latest upstream version without mutating the bucket file. Use `app@version` or `--version` to install an exact discovered version, including downgrades:

```bash
scoopix upgrade micro@2.0.15
scoopix upgrade micro --version 2.0.15
```

Use `versions` to see where version information comes from:

```bash
scoopix versions micro
```

It reports three sources: `installed`, `bucket`, and `source`. Bucket manifests may keep a bounded curated history, for example the last 3 major versions, 3 minor versions per major, and 3 patch versions per minor. When a bucket is local and git-backed, Scoopix can also recover older bucket versions from git history. `source` is realtime discovery from `versionsFinder`.

Save preferred versions outside buckets when you want a portable list to share or move between machines:

```bash
scoopix save micro@2.0.15 --reason "preferred terminal editor"
scoopix saved
scoopix unsave micro@2.0.15
```

Saved versions live in `~/.scoopix/saved-versions.json`, separate from bucket manifests. Multiple versions may be saved for the same app, which is useful for tools such as Java where several versions are intentionally kept and switched between.

Use strict bucket mode when you want reproducible manifest-only installs:

```bash
scoopix upgrade micro --from-bucket
```

Use `--update-bucket-manifest` to persist the resolved version back into a local bucket manifest. This rewrites versioned artifact URLs and paths, but leaves `versionsFinder` unchanged:

```bash
scoopix upgrade micro@2.0.15 --update-bucket-manifest
```

For bucket maintenance, prefer `bucket apply` over the legacy top-level update form:

```bash
scoopix bucket discover main/rtee
scoopix bucket apply main/rtee 0.1.7
scoopix bucket lint main
```

To keep a bucket current, run `bucket autoupdate` on a schedule, for example once a day (cron, Synology Task Scheduler, or Windows Task Scheduler). Users then see the new versions with their next `scoopix fetch`, at most a day late:

```bash
scoopix bucket autoupdate --dry-run   # report what would change, and check that the new downloads exist
scoopix bucket autoupdate             # all local buckets: update, commit, push
scoopix bucket autoupdate dev         # one bucket; dev/micro for one app
```

For every app with a `versionsFinder` in a local bucket, it takes the newest discovered version that is newer than the manifest and not ignored with `bucket ignore`. Then it:

- checks that every changed download URL exists, and leaves the app unchanged if one doesn't;
- recomputes each pinned `sha256` whose URL changed;
- edits the manifest text in place, so the file keeps its formatting;
- makes one commit per app (`chore(micro): update to 2.0.15`, a Conventional Commits message) when the bucket is in git and the manifest file has no uncommitted changes;
- pushes at the end.

When the push is refused (no remote, or no rights), it warns and keeps the commits locally. `--no-push` commits only, and `--no-commit` writes the files only. Remote URL buckets are skipped, because they can't be edited in place: maintain a local clone instead. Apps whose versions come from `git-log` build from their git source and are skipped. The exit code is 1 when any app failed, so a scheduler can report it.

`scoopix update` is a compatibility alias for `scoopix fetch`.

Use `--force-bucket-update` to run `git pull --ff-only` for matching local git-backed buckets before resolving versions. Remote raw buckets are fetched when loaded.

### Example: Install `rhash` from source

```bash
scoopix install main/rhash
```

Scoopix will:

* Download the source tarball (cached under `~/.scoopix/cache`).
* Use Docker (`alpine:edge`) to build a static binary.
* Copy the built `rhash` into `~/.scoopix/apps/rhash/<version>/bin`.
* Create a shim at `~/.scoopix/bin/rhash`.

### Example: WireGuard on Synology

Scoopix can install WireGuard on Synology in one line after `scoopix` is installed with the Deno permissions it needs:

```sh
sudo scoopix install main/wireguard --system
```

This builds the `wg` userspace tool from `wireguard-tools`, builds the Synology kernel-module SPK in Docker using Synology toolkit tarballs for the detected DSM/platform, and uses the open `vegardit/synology-wireguard` packaging recipe instead of an opaque binary SPK.

See [WIREGUARD.md](WIREGUARD.md) for the full Synology install, test, router, client, and permanent-server notes.

### Example: rsync with a matching ssh on Windows

```sh
scoopix install rsync
rsync -a --partial /e/data/ user@nas:/volume1/backup/data/
```

rsync starts ssh as a child process and talks to it over POSIX pipes, so an MSYS2 rsync paired with Windows OpenSSH (`C:\Windows\System32\OpenSSH\ssh.exe`) hangs or reports "connection unexpectedly closed". `main/rsync` installs MSYS2 rsync and MSYS2 ssh together on one runtime:

* Self-contained: the exes and every `msys-*.dll` they need, including its own `msys-2.0.dll`, come from pinned, sha256-checked MSYS2 packages. Git for Windows is not needed.
* `rsync` uses the bundled ssh by default. To pass ssh options, write them as usual, for example `-e "ssh -p 5022"` or `-e "ssh-msys -p 5022"`: inside rsync both names resolve to the bundled ssh, because the `rsync` launcher puts the bundle first on PATH for rsync only. Your shell's own `ssh` is unchanged. Your own `RSYNC_RSH` also still wins.
* The bundled ssh is exposed as `ssh-msys`, so it never shadows Windows `ssh`.
* `~` is your Windows profile, so ssh finds `~/.ssh`. Use `/c/...` style paths: `C:/...` is read as a remote host named `C`.
* Windows x86_64 only, because MSYS2 publishes these packages only for x86_64. Linux and Synology already have rsync and ssh (on Synology, use `--rsync-path=/opt/bin/rsync` for the Entware rsync).

The manifest uses the multi-archive fields: `archives` (each `{url, sha256}`), `extract: "tar.zst"`, `extractRoot`, `keep`, `shims`, `env`, `envArgs`, `aliases`, `pathPrepend`, and `files`. Commands get small `sh` and `.cmd` launchers instead of symlinks, because Windows looks for DLLs next to a symlink, not next to its target. `envArgs` passes `RSYNC_RSH` as a leading `--rsh=` argument: an MSYS2 program started from Git Bash runs on a different `msys-2.0.dll` build, so it sees only the environment Git Bash itself started with, not variables set or exported in the shell, but it does receive arguments.

## Install Risk Model

Scoopix treats bucket manifests as executable install intent. A package may download a released binary, compile source locally, build inside Docker, or run delegated commands. These are not simply "safe" or "unsafe" categories; each path has a different trust chain.

The useful questions are: who produced this source or artifact, can its integrity be verified, can it be rebuilt from declared inputs, can the build path be understood, what permissions does it get, and who is accountable for it?

A precompiled binary asks you to trust the publisher's release process. That can be a strong trust signal when maintainers are reputable and publish stable artifacts, checksums, signatures, release notes, SBOMs, attestations, or reproducible-build evidence. The risk is that the final executable is harder to inspect directly, so trust depends on provenance, integrity checks, and maintainer practices.

A source build asks you to trust the declared source and the build environment. A locally compiled executable is not opaque merely because it is compiled: if the source, dependencies, compiler, build flags, and build steps are known, the executable is the result of those inputs. The risk is compositional: source behavior, dependencies, build scripts, compiler/toolchain, platform libraries, and runtime permissions all contribute.

Simple source builds are easier to reason about. A single-file Rust program compiled with `rustc` and no external dependencies has a smaller trust surface than a project that downloads dependencies, runs build scripts, generates code, or invokes arbitrary shell commands. Complex source builds can hide behavior in dependency trees, build hooks, generated artifacts, or platform-specific tooling.

Docker builds add isolation and repeatability, but they add another trust boundary: the container image, Docker daemon, mounted paths, network access, and commands run inside the container. Docker is useful for containing build dependencies, not a guarantee that the result is safe.

Delegated shell commands are the highest-risk installer path because the manifest can directly run arbitrary commands. They should be reviewed like scripts you would paste into a terminal.

Scoopix uses explicit approval flags to make these trust decisions visible. For example, `--approve-rustc-build` means: "I reviewed enough of this source/build path to allow Scoopix to compile it and place the resulting executable on my `PATH`."

```bash
scoopix install main/rtee --approve-rustc-build
```

The safest install path is not determined by whether the package starts as source or binary, but by how much of the chain from author to executable is inspectable, verifiable, reproducible, and constrained.

## 📂 Directory Layout

```
~/.scoopix/
  ├── apps/       # per-app, per-version installs
  │   └── micro/2.0.13/bin/micro
  ├── bin/        # shims → apps/<name>/current/bin/<binary>
  ├── buckets/    # user buckets (JSON manifests)
  ├── cache/      # downloaded tarballs, source archives
  ├── share/man/  # installed man pages
  └── temp/       # build/extraction scratch, symlinked to temp, usually clean
```

Future Windows shim option: Scoopix currently uses simple shims in `~/.scoopix/bin`. A Scoop-style generic launcher plus adjacent `.shim` metadata may be added for Windows, especially for tools that need sidecar DLLs, a specific working directory, extra environment variables, or launcher-managed arguments.

## FAQ

### Should Scoopix follow the XDG Base Directory Specification?

Scoopix keeps the Scoop-style install root as the default instead of splitting files across the [XDG Base Directory Specification](https://specifications.freedesktop.org/basedir/latest/#index). The default layout is intentionally portable and inspectable:

```text
~/.scoopix/
  apps/
  bin/
  buckets/
  cache/
  temp/
  state/
  share/man/
```

This fits Scoopix's goals across Linux, Synology, Entware, WSL, Git Bash, and Windows-adjacent workflows. A single root is easy to copy, delete, back up, inspect, and reason about on constrained systems. It also preserves the Scoop mental model: one home, per-version app directories, a `current` link, cache, buckets, state, and shims in a predictable place.

XDG is still useful for users who want freedesktop-style integration. It should be treated as an opt-in layout, not the default. `SCOOPIX_HOME` should continue to override everything because it is the clean portable mode.

A future `SCOOPIX_XDG=1` mode could map paths like this:

```text
apps        -> $XDG_DATA_HOME/scoopix/apps
buckets     -> $XDG_CONFIG_HOME/scoopix/buckets or $XDG_DATA_HOME/scoopix/buckets
state       -> $XDG_STATE_HOME/scoopix
cache       -> $XDG_CACHE_HOME/scoopix
temp        -> $TMPDIR/scoopix or $XDG_CACHE_HOME/scoopix/temp
bin         -> $HOME/.local/bin or a configured Scoopix bin directory
man         -> $XDG_DATA_HOME/man or $XDG_DATA_HOME/scoopix/share/man
```

If the corresponding XDG variables are unset, the usual freedesktop defaults would apply, such as `$HOME/.local/share`, `$HOME/.config`, `$HOME/.local/state`, and `$HOME/.cache`.

An XDG mode should not change package semantics. `apps/<name>/<version>`, `current`, shims, cache, buckets, state, and provenance should behave the same regardless of layout. The layout choice should only affect where those directories live.

Practical policy: keep `~/.scoopix` as the default portable root, consider XDG as an opt-in layout later, and always make `scoopix config path` / `scoopix info` show the resolved paths.

## 📖 History

* **2026-06-15** – Added the full Synology WireGuard path: generic host/DSM doctor data, source-built `wireguard-tools`, source-built Synology kernel-module SPK, system install/start checks, safe local and remote peer tests, `wg` command metadata in `list`, automatic path/manpath initialization, automatic default `main` bucket setup, and one-line `sudo scoopix install main/wireguard --system`.
* **2025-09-07** – v0.1.0 - Initial release inspired by Scoop, focused on Synology/Entware.
* Added features:
  * Source builds via Docker
  * Architecture-aware manifests
  * Caching (downloads, Docker images)
  * Man page installation
  * Portable mode (`SCOOPIX_HOME` override).
  * Logging (`-v`/`-vvv` verbosity and `-q`/`-qq` quiet).

## Current Status

Working now:

* `install` creates versioned app installs, a stable `current` link, and command shims in `~/.scoopix/bin`.
* `install --as <name>` can expose the primary command under a different shim name, and `--shim-prefix <prefix>` can namespace every shim from multi-command packages.
* `uninstall` removes recorded Scoopix-owned shims, including aliased or prefixed shims, and reminds Bash users to run `hash -r` when a shell command cache points at a removed shim.
* `config path` configures both shell startup files and, on Windows, the Windows user `PATH`; `--remove` reverses only Scoopix PATH entries.
* `versionsFinder` discovers installable versions from GitHub releases, web indexes, multiple web regex sources, and Git file history.
* `upgrade micro` follows the installed owner bucket and can upgrade from upstream `versionsFinder`.
* `srcVersionDetector` can extract a formal source version and inject the derived build version into friendly source builds.
* `install main/rtee --approve-rustc-build` compiles a Git-backed single-file Rust source with local `rustc`, stores provenance, and installs the generated executable.
* `install ./tool.rs --approve-rustc-build` performs a direct local Rust source install without a bucket entry, caches the exact source bytes, derives a hash-based install version, and stores local source provenance.
* `info <app>` shows installed provenance such as Git commit, author, committer, signature status, builder, build time, user, and host when available.
* Archive installs can preserve extracted application trees and expose multiple shims, used by the Windows ArangoDB package.
* Manifest `healthcheck` can verify the installed target after install or upgrade.
* Multi-archive packages (`archives` with pinned sha256, in-process `tar.zst`/`tar.gz` extraction, launchers with env defaults) build self-contained bundles such as `main/rsync`, MSYS2 rsync plus ssh for Windows.
* Single-`url` packages can pin a `sha256` next to `url`. It is checked on every install, against a fresh download or the cached file; on a mismatch the cached file is removed and the install stops. `scoopix info <name>` shows the verified hash as `download sha256`.

## 📝 Roadmap and Work Log

All work, both completed and open, is tracked in [`.act/acts.md`](.act/acts.md). Each item ("act") lists its status, and closed acts record what changed and how it was verified. Longer designs live next to it, e.g. [act42](.act/act42-add-live-source-installs-that-rebuild-rust-and-d.md) for live source installs.

## 🙏 Thanks

* Inspired by [Scoop](https://scoop.sh/), the minimal Windows package manager.
* Built on [Deno](https://deno.land/), a sane and modern runtime for typescript language.
* Thanks to the open-source tools that Scoopix installs: `fd`, `rhash`, `micro`, and many more.
* Thanks to Synology/Entware/WSL communities for motivating a **rootless, portable installer**.

> **Scoopix – portable, user-friendly installs for systems where apt/opkg/ipkg/snap don’t fit.**
