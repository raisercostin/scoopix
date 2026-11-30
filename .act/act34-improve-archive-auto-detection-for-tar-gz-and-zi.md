Progress (2026-11-30): multi-archive packages detect `.tar.zst` and `.tar.gz` from the URL and unpack in-process (`node:zlib` zstd/gunzip plus `jsr:@std/tar` `UntarStream`); `extract` also accepts `tar.zst` for single-URL packages.
Open: single-`url` packages still need an explicit `extract`; `zip` still goes through the external `unzip`.
