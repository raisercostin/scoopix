## Goal

`scoopix install --live <source>` follows the source path (later: URL) so edits take effect on the next run, for Rust, TypeScript/Deno, Java/JBang, Nu, and similar script/source workflows. Today `--live` only runs the original file for interpreted scripts; for Rust it records `source mode: live` and still requires `scoopix upgrade <name>`.

## Proposed design for Rust

- Live shim: for a live Rust app, generate a shim that checks freshness before running the binary, instead of pointing straight at the compiled exe.
- Cheap freshness check: compare the source file's `mtime:size` with a stamp written at build time (`apps/<name>/<version>/.live-stamp`). Touching the file without changing it may trigger a rebuild, which is acceptable. No hashing and no Deno startup on the fast path.
- Rebuild path: on a stamp mismatch the shim runs `scoopix upgrade <name> --approve-rustc-build --quiet` under the existing install lock, then runs the new `current` binary with the original arguments.
- Approval: `install --live --approve-rustc-build` records a persisted approval for that path and the rustc strategy, so rebuilds on run need no flag (see the persisted approvals act).
- Build failure: print the rustc error and exit nonzero instead of running a stale binary; allow an opt-out such as `SCOOPIX_LIVE_STALE_OK=1`.
- Version pruning: every edit creates a new version directory, so live installs keep only `current` plus one previous build.
- Shims per platform: an sh shim (Linux and Git Bash) and a `.cmd` shim (cmd/PowerShell) holding the stamp check; the Windows `.exe` shim launcher could absorb this later.

## Acceptance

- Install `--live` once, edit the `.rs` file, run the command: the change is visible without running `upgrade`.
- An unchanged source runs with no rebuild and no measurable overhead.
- A compile error leaves the previous build installed and reports the error.
