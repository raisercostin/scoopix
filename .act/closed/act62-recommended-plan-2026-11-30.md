## Recommended plan (2026-11-30)

Delegate to rbang; don't build a second Cargo pipeline in scoopix. rbang already owns the directive parser (//DEPS with features, //SOURCES recursion, //FILES, //COMPILE_OPTIONS), the Cargo project cache, the shared build cache with the user's own `rbang ownurls.rs` runs, and a version scheme that matches scoopix's (UTC `YYYYMMDDTHHmmss`, `.h<hash>`, `+<builder>`). Two implementations of the directives would drift.

### Routing
- A local or remote `.rs` source goes to the rbang route when its leading comment block (column 0, before code) has `//DEPS`, `//SOURCES`, `//FILES` or `//COMPILE_OPTIONS`, or its first line is `#!/usr/bin/env rbang`. Every other `.rs` keeps today's `rustc` route, so plain scripts (rbang.rs, rtee.rs, sudo.rs) don't need rbang.
- rbang missing from PATH: fail with the exact fix, `scoopix install main/rbang --approve-rustc-build`, then retry. rbang is std-only, so the existing rustc route builds it. Add `rbang` to scoopix-main.json (git source https://github.com/raisercostin/rbang, path rbang.rs, srcVersionDetector on `const VERSION`). Auto-installing rbang can come later.

### Build
1. Version: run `rbang info tools <source>` and use its `version` field (it needs adding to rbang, see below) as the install version, instead of scoopix's own hash. For a single-file script the two are identical; with //SOURCES or //FILES only rbang knows all the inputs.
2. Build from the real source path, not the `direct-sources` snapshot: the snapshot has only the main file, so //SOURCES and //FILES would break, and rbang reads git info (repo, commit, dirty state) from the real folder. Keep the snapshot for provenance only.
3. Command: `rbang export exe -O <apps>/<name>/<version>/bin/<name>.exe <source>`, a one-shot copy that rbang doesn't track (it needs adding to rbang, see below). Don't use `rbang build -O`: it records the output path and replaces that file on later rebuilds, which would rewrite an immutable version folder.
4. Builder label: set `RBANG_BUILDER=scoopix` for the rbang call, so `--version` shows `<version>+scoopix` and `--about` says scoopix built it through rbang (this also needs adding to rbang).
5. Provenance: builder `rbang`, rbang's version, the `inputs` list from `rbang info tools` (for live staleness later), the cargo/rustc versions.
6. Progress: the first build of a script like ownurls compiles about 100 crates, including C code for rusqlite `bundled` and zstd, which takes minutes. Show cargo's output (`rbang --verbose`), or at least say that it's compiling crates.

### Trust gate
Cargo downloads third-party crates and runs their `build.rs`, which is more than compiling one local file. Accept `--approve-rustc-build` for now (the user's command uses it), but print once that it also covers downloading crates and running their build scripts. A separate `--approve-cargo-build` can be split out when persisted approvals land (act31).

### --live
For the rbang route, a live install's command runs `rbang run <source> "$@"` (sh launcher plus .cmd, like main/rsync's launchers). rbang rebuilds only when an input changed, checking input mtimes with no git process, then runs the result. That gives the act42 behaviour (edit, run, see the change) for these scripts now. Trade-off: rbang keeps only the latest build, so act42's switch-back-to-an-earlier-build design still applies to the rustc route and for rollback.

### Remote URLs
For a remote `.rs` URL, download it to the snapshot as today and run rbang on the snapshot. //SOURCES and //FILES of remote scripts aren't fetched, so fail clearly if a remote script declares them.

### rbang prerequisites (rbang repo, small)
- `rbang info tools`: add `"version"` (script_version without `+builder`) and `"inputs"` (script, //SOURCES, //FILES with folders expanded).
- `rbang export exe -O <file> <script.rs>`: build if needed, copy the binary (copy, not hardlink, since the target is a versioned folder), print the path, no tracking.
- `RBANG_BUILDER` env: overrides the `+rbang` label in SCRIPT_VERSION and `--about`.
- Accept MSYS paths (`/d/home/...`) like scoopix does since b668286. Today `rbang info tools /d/...` fails with os error 3.

### Acceptance
- `scoopix install /d/home/raiser/work/2026-11-28-ownurls/ownurls.rs --approve-rustc-build` installs; `ownurls --version` prints the same version as `rbang info tools` plus `+scoopix`.
- Without rbang on PATH, the error names `scoopix install main/rbang --approve-rustc-build`.
- `--live`: edit ownurls.rs, run `ownurls --version`, the new version shows with no `scoopix upgrade`.
- rbang.rs, rtee.rs and sudo.rs still install through plain rustc.
- The version folder's exe isn't replaced when the user later runs `rbang ownurls.rs`.
