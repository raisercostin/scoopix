Make reinstall accept the same spec as install (source paths and URLs)
Users repeat the install command with `re` in front, but reinstall only accepts an installed app name:

    $ scoopix reinstall /d/home/raiser/work/2026-11-28-ownurls/ownurls.rs --approve-rustc-build
    [ERROR] Reinstall failed: /d/home/raiser/work/2026-11-28-ownurls/ownurls.rs
    Reason: '/d/home/raiser/work/2026-11-28-ownurls/ownurls.rs' is not installed.

`scoopix reinstall ownurls` works, because the installed app is direct/ownurls.

Expected: reinstall accepts every spec install accepts: a local source path (MSYS /d/... included, see nativeLocalPath), a remote .rs/.ts URL, git+ specs, bucket/app and app@version. A source spec resolves to its installed app with the same name logic as install (installedAppName: --name, the source file name, or the bucket app name). Then reinstall either reuses the recorded source, or installs from the given spec when it differs, for example a moved file. Options must match install too (--approve-rustc-build, --live, --name, --shortcut/--no-shortcut, --autostart). When the spec is not installed, say so and suggest `scoopix install <spec>` instead of only "is not installed".
