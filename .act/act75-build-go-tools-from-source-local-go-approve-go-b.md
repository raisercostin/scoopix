build Go tools from source (local go, --approve-go-build), first ipatool-src

Why: scoopix builds sources only with local rustc (rbang, rtee, sudo) or Docker (rhash). Go tools such as
ipatool ship release binaries (bucket entry `ipatool`, sha256-pinned), but a source build lets the user run
code built from readable source and patch a tool when upstream lags (ipatool breaks when Apple changes login).
Go is already installed locally (scoop go 1.26.6).

Plan:
- manifest `"type": "src"` with a `"go": { "package": ".", "ldflags": [...] }` block (mirror `rustc`)
- new approval flag `--approve-go-build` (go downloads modules from the internet, like crates for rustc)
- download the release tag tarball, `CGO_ENABLED=0 go build -trimpath -o <bin>.exe` with the version in -ldflags
- then shim, healthcheck and versionsFinder as for binary entries; tests like the rustc builder
- bucket: add `ipatool-src` next to the binary `ipatool` (binary stays the default)

Rejected for now:
- Docker `golang` image with GOOS=windows: needs Docker running, slower, and the docker path collects one Linux-style output.
- replacing the binary `ipatool` entry: the pinned release binary already works; source is an option, not the default.

Context: came up while installing ipatool for ownpad act06 (d:/home/raiser/work/2026-12-05--ownpad).
