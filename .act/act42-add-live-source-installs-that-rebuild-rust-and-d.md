## Goal

`scoopix install --live <source>` follows the source path (later: URL) so edits take effect on the next run, for Rust, TypeScript/Deno, Java/JBang, Nu, and similar script/source workflows. Today `--live` only runs the original file for interpreted scripts; for Rust it records `source mode: live` and still requires `scoopix upgrade <name>`.

## Proposed design for Rust

- Live shim: for a live Rust app, generate a shim that checks freshness before running the binary, instead of pointing straight at the compiled exe.
- Cheap freshness check: compare the source file's `mtime:size` with a stamp written at build time (`apps/<name>/<version>/.live-stamp`). Touching the file without changing it may trigger a rebuild, which is acceptable. No hashing and no Deno startup on the fast path.
- Rebuild path: on a stamp mismatch the shim runs `scoopix upgrade <name> --approve-rustc-build --quiet` under the existing install lock, then runs the new `current` binary with the original arguments.
- Approval: `install --live --approve-rustc-build` records a persisted approval for that path and the rustc strategy, so rebuilds on run need no flag (see the persisted approvals act).
- Build failure: print the rustc error and exit nonzero instead of running a stale binary. `current` stays on the last good build. The message lists the installed versions and the command to run one, e.g. `scoopix switch rbang@<version>`. Possible opt-out to run the last good build anyway: `SCOOPIX_LIVE_STALE_OK=1`.
- Rolling back: switching to an earlier version must pause live rebuilds, otherwise the next run rebuilds from the edited source again. Reuse `pin`: `switch` on a live app pins it (or suggests `scoopix pin`), and `unpin` resumes following the source.
- No pruning: every build stays as its own `apps/<name>/<version>` directory so any earlier build can be switched back to. Cleanup stays an explicit user action (future `scoopix cleanup <name>`).
- Shims per platform: an sh shim (Linux and Git Bash) and a `.cmd` shim (cmd/PowerShell) holding the stamp check; the Windows `.exe` shim launcher could absorb this later.

## Acceptance

- Install `--live` once, edit the `.rs` file, run the command: the change is visible without running `upgrade`.
- An unchanged source runs with no rebuild and no measurable overhead.
- A compile error leaves the previous build installed and reports the error with the switch command.
- After `scoopix switch <name>@<older>`, runs use that build and do not rebuild until unpinned.
- All earlier builds remain installed.

## Alternative considered: script-owned autoupdate

Some scripts already rebuild themselves. rbang.rs has `--dev-autoupdate`: it compares the mtime of `rbang.rs` (in the current directory, or next to the executable) with the executable, compiles with `rustc --edition 2024 -O`, and replaces the executable in place after the run.

Scoopix could detect this (for example a marker in the source such as `--dev-autoupdate`, or an explicit directive) and have the shim call `<bin> --dev-autoupdate` with the source path passed via an env var. Not chosen as the default because:

- It overwrites the binary inside a versioned `apps/<name>/<version>` directory, so the version, artifact hash and provenance no longer match what runs, and there is no earlier version to switch back to.
- It compiles outside Scoopix's rustc approval gate and with its own flags.
- It finds the source only via the current directory or next to the exe; an installed copy needs the source path passed in.
- It is a per-script convention, while the Scoopix shim works for any `.rs` file.

Possible later combination: when a live-installed source supports self-update, Scoopix keeps rebuild ownership and the script's own flag is left for use outside Scoopix.
