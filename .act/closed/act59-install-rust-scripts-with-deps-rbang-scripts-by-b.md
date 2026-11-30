Install Rust scripts with //DEPS (rbang scripts) by building them with cargo
`scoopix install ownurls.rs --approve-rustc-build` fails with 119 rustc errors ("cannot find attribute `serde`"): the script declares crates in jbang-style headers that scoopix ignores, and scoopix compiles single files with plain `rustc` only.

Example, D:/home/raiser/work/2026-11-28-ownurls/ownurls.rs:
    //DEPS anyhow:1 base64:0.23 hex:0.4 sha2:0.11 serde_json:1 chrono:0.4 rusty-leveldb:4
    //DEPS rusqlite:0.43:bundled serde:1:derive clap:4:derive zstd:0.13:zstdmt

Directive format (from rbang's usage text, D:/home/raiser/work/2026-11-28--rbang/rbang.rs): column 0, before code, space-separated, repeatable; `//DEPS name:version[:features]` (name alone = any version, features comma-separated); also //SOURCES, //FILES, //DESCRIPTION, //COMPILE_OPTIONS (passed as RUSTFLAGS).

Options:
- Build in-house: when a script has //DEPS, write a cache Cargo project (Cargo.toml with [[bin]] path = the cached source snapshot, deps from the directives), run `cargo build --release`, copy the exe into apps/<name>/<version>/bin. Same trust gate as rustc (--approve-rustc-build, or a cargo-specific one since cargo downloads crates).
- Delegate to rbang when installed (`rbang build -O <dest> <script.rs>`), and fall back to the in-house build otherwise.

Keep the scoopix version scheme and set SCRIPT_VERSION (with the `+scoopix` builder suffix, as rbang documents) so the script's --version matches. Plain scripts without //DEPS keep the rustc path. Should also work for --live and remote .rs URLs.
