## Goal

Install single-file Rust tools directly from remote URLs without requiring a bucket entry.

Required example:

```bash
scoopix install https://github.com/raisercostin/scripts/blob/main/jbangfix.rs --approve-rustc-build
```

Current installation resolves this URL as a bucket app name and reports app not found. Direct local Rust installs work; remote URL installation was deferred in act07 and remains unchecked in README.md.

Reuse the existing source build, versioning, cache, provenance and shim pipeline. Support GitHub blob, raw HTTP and existing Git source URL conventions. Preserve remote identity so `scoopix upgrade jbangfix --approve-rustc-build` refreshes from its source without a bucket. Verify install, executable, provenance and upgrade using an isolated install root.
