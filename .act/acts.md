# Acts

- [ ] `act01` Command Autocomplete #status/open
- [x] `act02` Version Sources #status/closed
- [ ] `act03` Scoopix Completion Targets #status/open
- [x] `act04` Deno Git Bash PATH #status/closed
- [x] `act05` Cross-Agent MCP Building Blocks #status/closed
- [x] `act06` ArangoDB Windows Installer #status/closed
- [x] `act07` Rustc Source Installer #status/closed
- [x] `act08` Command Taxonomy #status/closed
- [x] `act09` Uninstall Lifecycle #status/closed
- [x] `act10` add top-level fetch command for metadata refresh #status/closed
- [x] `act11` keep update as compatibility alias for fetch #status/closed
- [x] `act12` move manifest version mutation to bucket apply or bucket set-version #status/closed
- [x] `act13` add reinstall command for same source version rebuild #status/closed
- [x] `act14` add pin and unpin where pin also holds automatic upgrades #status/closed
- [x] `act15` add switch command for selecting installed app versions #status/closed
- [x] `act16` add downgrade command for explicit older version installs #status/closed
- [x] `act17` add bucket maintainer discover apply import ignore test commit push reset lint workflow #status/closed
- [x] `act18` add artifact hash to install provenance #status/closed
- [x] `act19` add live install mode for source paths #status/closed
- [x] `act20` fix uninstall for local direct source app identities listed as installed #status/closed
- [x] `act21` define Scoopix command taxonomy for using apps using buckets and maintaining buckets #status/closed
- [x] `act22` Change list/search semantics: make 'scoopix list' show installed apps by default; keep 'scoopix installed' as alias; add 'scoopix list --all' to list all configured bucket apps; preserve 'scoopix list --installed' as compatibility; add 'scoopix search [query]' and 'scoopix available [query]' for bucket/catalog apps, where query is optional and omitted query lists all available apps; consider 'scoopix bucket apps [bucket]' later for per-bucket catalog listing; update README/help/tests #status/closed
- [x] `act23` Fix uninstall semantics to match Scoop-style installed-version lifecycle: current Scoopix behavior is a UX bug because 'scoopix list --installed' shows only the current version but 'scoopix uninstall <app>' refuses when old version directories exist. User reproduced with 'scoopix list --installed' showing local/act-dev current 0.1.0-20260906.4.main.g194fd20.h330d138e199e, then 'scoopix uninstall act-dev' failed because an older 0.1.0-20260906.4.main.g194fd20.he318a31b4004 directory also existed. Compared against Scoop with 'scoop uninstall wiztree', which removed current shims/current link and older version 4.27 without requiring a version. Desired Scoopix behavior: 'scoopix uninstall <app>' removes all installed version dirs, current link, shims, and Scoopix installer metadata for the app; 'scoopix uninstall <app>@<version>' removes only that version and should refuse if that version is current unless a force/all option or switch happens first; add future 'scoopix cleanup <app>' to remove old versions while keeping current; future 'scoopix purge <app>' should remove persisted app data once persist exists. Rationale: installed versions under apps/<app>/<version> are disposable package artifacts, while future persist/<app> should be durable user/app data kept across uninstall/reinstall unless purged. Tests needed: install same direct local source twice with different hashes, list installed shows current, uninstall unqualified removes both versions and shims, uninstall qualified removes only non-current old version, uninstall qualified current refuses with clear message, future cleanup keeps current and removes old versions. #status/closed
- [x] `act24` Clarify and fix qualified uninstall ownership semantics: user reproduced 'scoopix list' showing local/rteel installed, then 'scoopix uninstall rteel' failed because multiple rteel version directories exist, and 'scoopix uninstall dev/rteel' produced the same multiple-version error even though the installed owner is local/rteel and dev/rteel is not the owner. This creates ambiguity about whether '--all' would remove all packages named rteel across owners or only the requested bucket/app identity. Desired semantics: unqualified 'scoopix uninstall rteel' resolves by installed owner and should apply only to that app identity; qualified 'scoopix uninstall local/rteel' applies only to owner local/rteel; qualified 'scoopix uninstall dev/rteel' should refuse with a clear owner mismatch if rteel is installed as local/rteel, unless an explicit replace/adopt behavior is introduced later. '--all' should mean all installed versions for the resolved package identity, not all packages with the same app name across buckets. Related to act23 but distinct: act23 covers removing all version dirs by default; this bug covers bucket-qualified ownership resolution and '--all' scope clarity. Tests needed: install local/rteel with multiple versions and have a dev/rtee or dev/rteel catalog candidate; verify unqualified uninstall resolves local owner, local-qualified uninstall resolves same owner, wrong bucket-qualified uninstall refuses with owner mismatch, and '--all' deletes only the resolved owner's version dirs/shims/state. #status/closed
- [x] `act25` Support bucketless remote Rust source URL installs and upgrades #status/closed
- [x] `act26` Explain install ownership collisions and lock failures with actionable recovery guidance #status/closed
- [x] `act27` Fix direct local source install from git repo with unborn HEAD and Windows SHELL path detection #status/closed
- [ ] `act28` Add Scoop-style Windows .exe shim launcher with .shim metadata for sidecar DLLs, cwd, env, and arguments #status/open
  - [ ] `act54` Bug: rtee ssh-msys fails with os error 3 because ssh-msys is a sh launcher behind MSYS links #status/open
- [ ] `act29` Add Docker-backed Rust/source builds and fallback behind an explicit --approve-docker-build trust gate #status/open
- [ ] `act30` Extend direct HTTP/Git URL installs beyond single-file Rust and Deno scripts #status/open
- [ ] `act31` Persist approval records keyed by source URL, version, commit/hash, and build strategy #status/open
- [ ] `act32` Add dry-run output for PATH configuration and removal #status/open
- [ ] `act33` Add automated tests for PATH config strategies and Windows registry updates #status/open
- [ ] `act34` Improve archive auto-detection for tar.gz and zip #status/open
- [x] `act35` Add Scoop-style hash checking for downloads #status/closed
- [ ] `act36` Show signature and checksum details in info for binary and source installs #status/open
- [ ] `act37` Explore URL-first package conventions so buckets shrink to catalogs and overrides #status/open
- [ ] `act38` Support distributed community buckets #status/open
- [ ] `act39` Add automated tests and CI integration #status/open
- [ ] `act40` Add more modern tools for Synology: gdu, bat, iotop, ripgrep, ag, duf, fzf, plocate, zstd #status/open
- [ ] `act41` Add opt-in SCOOPIX_XDG=1 layout mapping Scoopix directories to XDG base directories #status/open
- [ ] `act42` Add live source installs that rebuild Rust and delegate scripts when the source changes #status/open
- [x] `act43` Show live source mode in install output and list, and switch mode on reinstall #status/closed
- [x] `act44` Fix list --all to include local installs and mark only the installed owner; make --full show install sources #status/closed
- [x] `act45` Rename bucketless install owner from local/source to direct; show bucket manifest source in list --full when provenance is missing #status/closed
- [x] `act46` Show list --full as aligned blocks with version, flags, description, and source #status/closed
- [x] `act47` Show list as command, bucket/name:version, and @ [live:]source columns #status/closed
- [x] `act48` Add self-contained MSYS2 rsync+ssh package to the main bucket with a matching RSYNC_RSH default #status/closed
- [x] `act49` Show PATH shadowing and hash -r hint after install #status/closed
- [x] `act50` Resolve ssh and ssh-msys inside rsync -e to the bundled ssh #status/closed
- [x] `act51` Explain in the rsync manifest why it bundles its own ssh, and print manifest notes after install #status/closed
- [x] `act52` Fix reinstall for packages without versionsFinder #status/closed
- [x] `act53` Add bucket autoupdate for daily manifest version bumps with commit and push #status/closed
- [x] `act55` Strip debuginfo from rustc-built Rust installs #status/closed
- [x] `act56` Include commit time in git-derived versions, same as rbang #status/closed
- [x] `act57` Version timestamps in UTC, mtime for uncommitted edits, builder id in SCRIPT_VERSION #status/closed
- [x] `act58` Pass commit, repo, source and build details to Rust builds #status/closed
- [x] `act59` Install Rust scripts with //DEPS (rbang scripts) by building them with cargo #status/closed
  - [ ] `act64` Live installs of rbang scripts run rbang run <source> (edit and run without upgrade) #status/open
  - [x] `act61` Plan: install //DEPS scripts by delegating to rbang (route, version, export exe, live, trust) #status/closed
    - [x] `act63` rbang prerequisites ready (rbang 014f581, rbang act13): info tools version/inputs, export exe, RBANG_BUILDER, MSYS paths #status/closed
- [x] `act60` Accept MSYS /d/... paths for local sources and buckets on Windows #status/closed
- [x] `act62` ~~Recommended plan (2026-11-30)~~ ## #status/deleted
- [x] `act65` Autoupdate commits use Conventional Commits: chore(<app>): update to <version> #status/closed
- [x] `act66` Add shortcut and autostart commands for per-user Start menu and login entries #status/closed
- [x] `act67` Suggest the command for a mistyped one instead of looking it up as an app #status/closed
- [x] `act68` Create the Start menu entry by default for desktop apps and keep entries across reinstall #status/closed
- [x] `act69` Start console desktop apps from shortcuts through a windowless app-w.exe twin #status/closed
- [x] `act70` Put the windowless app-w.exe twin on PATH next to the console command #status/closed
- [ ] `act71` Replace the windowless <app>w.exe twin with a single console exe using consoleAllocationPolicy=detached on Windows 11 #status/open
- [ ] `act72` Make reinstall accept the same spec as install (source paths and URLs) #status/open
- [ ] `act73` Write Medium articles about scoopix, in the style of the skills CLI guide #status/open
- [x] `act74` Keep the live source mode on reinstall and upgrade; reinstall --live/--no-live #status/closed
- [ ] `act75` build Go tools from source (local go, --approve-go-build), first ipatool-src #status/open
- [x] `act76` Add simplex to the raisercostin scoop bucket #status/closed
- [x] `act77` Install Windows .msi packages, from a bucket entry or a bare url/file #status/closed
  - [ ] `act78` Say when a bare .msi url install is pinned and a bucket entry could upgrade it #status/open
- [x] `act79` Choose what install does when a command name is already on PATH #status/closed
- [x] `act80` Three ways to install: bucket, bucketless (peer to peer), bucket plus upstream updates #status/closed
- [ ] `act81` Keep app data with the install (Scoop persist) for apps like SimpleX #status/open
- [x] `act82` README quick start: Deno, then one line; what main installs today #status/closed

## Authors
- actor01 Local/User #actor/actor01

## Events

### act10
- 2026-09-07T12:47:40+03 #actor/actor01 created title="add top-level fetch command for metadata refresh"
- 2026-09-07T14:56:00+03 #actor/actor01 closed reason="implemented top-level fetch command and verified help plus isolated fetch"

### act11
- 2026-09-07T12:47:40+03 #actor/actor01 created title="keep update as compatibility alias for fetch"
- 2026-09-07T18:49:58+03 #actor/actor01 closed reason="implemented update as fetch compatibility alias"

### act12
- 2026-09-07T12:47:40+03 #actor/actor01 created title="move manifest version mutation to bucket apply or bucket set-version"
- 2026-09-07T14:56:00+03 #actor/actor01 closed reason="implemented bucket apply as preferred manifest version mutation command while keeping update compatibility warning"

### act13
- 2026-09-07T12:47:40+03 #actor/actor01 created title="add reinstall command for same source version rebuild"
- 2026-09-07T18:49:58+03 #actor/actor01 closed reason="implemented reinstall command for current app version or source identity"

### act14
- 2026-09-07T12:47:40+03 #actor/actor01 created title="add pin and unpin where pin also holds automatic upgrades"
- 2026-09-07T18:49:58+03 #actor/actor01 closed reason="implemented pin and unpin with pins skipped by bulk upgrade"

### act15
- 2026-09-07T12:47:40+03 #actor/actor01 created title="add switch command for selecting installed app versions"
- 2026-09-07T18:49:58+03 #actor/actor01 closed reason="implemented switch command for already installed versions"

### act16
- 2026-09-07T12:47:40+03 #actor/actor01 created title="add downgrade command for explicit older version installs"
- 2026-09-07T18:49:58+03 #actor/actor01 closed reason="implemented downgrade command for explicit older versions"

### act17
- 2026-09-07T12:47:40+03 #actor/actor01 created title="add bucket maintainer discover apply import ignore test commit push reset lint workflow"
- 2026-09-07T18:49:58+03 #actor/actor01 closed reason="implemented initial bucket maintainer discover apply import ignore test commit push reset lint workflow"

### act18
- 2026-09-07T12:47:40+03 #actor/actor01 created title="add artifact hash to install provenance"
- 2026-09-07T18:49:58+03 #actor/actor01 closed reason="implemented artifact sha256 provenance"

### act19
- 2026-09-07T12:47:40+03 #actor/actor01 created title="add live install mode for source paths"
- 2026-09-07T18:49:58+03 #actor/actor01 closed reason="implemented live direct source provenance mode with explicit upgrade refresh"

### act20
- 2026-09-07T12:47:40+03 #actor/actor01 created title="fix uninstall for local direct source app identities listed as installed"
- 2026-09-07T12:52:54+03 #actor/actor01 closed reason="not a Scoopix uninstall bug"

### act21
- 2026-09-07T12:48:24+03 #actor/actor01 created title="define Scoopix command taxonomy for using apps using buckets and maintaining buckets"
- 2026-09-07T14:56:00+03 #actor/actor01 closed reason="documented and implemented initial command taxonomy split for apps buckets and bucket maintenance"

### act22
- 2026-09-07T17:07:12+03 #actor/actor01 created title="Change list/search semantics: make 'scoopix list' show installed apps by default; keep 'scoopix installed' as alias; add 'scoopix list --all' to list all configured bucket apps; preserve 'scoopix list --installed' as compatibility; add 'scoopix search [query]' and 'scoopix available [query]' for bucket/catalog apps, where query is optional and omitted query lists all available apps; consider 'scoopix bucket apps [bucket]' later for per-bucket catalog listing; update README/help/tests"
- 2026-09-07T17:34:12+03 #actor/actor01 closed reason="implemented list default installed list all catalog search available optional query docs and autotest"

### act23
- 2026-09-07T17:14:38+03 #actor/actor01 created title="Fix uninstall semantics to match Scoop-style installed-version lifecycle: current Scoopix behavior is a UX bug because 'scoopix list --installed' shows only the current version but 'scoopix uninstall <app>' refuses when old version directories exist. User reproduced with 'scoopix list --installed' showing local/act-dev current 0.1.0-20260906.4.main.g194fd20.h330d138e199e, then 'scoopix uninstall act-dev' failed because an older 0.1.0-20260906.4.main.g194fd20.he318a31b4004 directory also existed. Compared against Scoop with 'scoop uninstall wiztree', which removed current shims/current link and older version 4.27 without requiring a version. Desired Scoopix behavior: 'scoopix uninstall <app>' removes all installed version dirs, current link, shims, and Scoopix installer metadata for the app; 'scoopix uninstall <app>@<version>' removes only that version and should refuse if that version is current unless a force/all option or switch happens first; add future 'scoopix cleanup <app>' to remove old versions while keeping current; future 'scoopix purge <app>' should remove persisted app data once persist exists. Rationale: installed versions under apps/<app>/<version> are disposable package artifacts, while future persist/<app> should be durable user/app data kept across uninstall/reinstall unless purged. Tests needed: install same direct local source twice with different hashes, list installed shows current, uninstall unqualified removes both versions and shims, uninstall qualified removes only non-current old version, uninstall qualified current refuses with clear message, future cleanup keeps current and removes old versions."
- 2026-09-07T18:49:58+03 #actor/actor01 closed reason="implemented Scoop style uninstall lifecycle and cleanup command"

### act24
- 2026-09-07T17:37:41+03 #actor/actor01 created title="Clarify and fix qualified uninstall ownership semantics: user reproduced 'scoopix list' showing local/rteel installed, then 'scoopix uninstall rteel' failed because multiple rteel version directories exist, and 'scoopix uninstall dev/rteel' produced the same multiple-version error even though the installed owner is local/rteel and dev/rteel is not the owner. This creates ambiguity about whether '--all' would remove all packages named rteel across owners or only the requested bucket/app identity. Desired semantics: unqualified 'scoopix uninstall rteel' resolves by installed owner and should apply only to that app identity; qualified 'scoopix uninstall local/rteel' applies only to owner local/rteel; qualified 'scoopix uninstall dev/rteel' should refuse with a clear owner mismatch if rteel is installed as local/rteel, unless an explicit replace/adopt behavior is introduced later. '--all' should mean all installed versions for the resolved package identity, not all packages with the same app name across buckets. Related to act23 but distinct: act23 covers removing all version dirs by default; this bug covers bucket-qualified ownership resolution and '--all' scope clarity. Tests needed: install local/rteel with multiple versions and have a dev/rtee or dev/rteel catalog candidate; verify unqualified uninstall resolves local owner, local-qualified uninstall resolves same owner, wrong bucket-qualified uninstall refuses with owner mismatch, and '--all' deletes only the resolved owner's version dirs/shims/state."
- 2026-09-07T18:49:58+03 #actor/actor01 closed reason="implemented qualified uninstall owner matching and all scope semantics"

### act01
- 2026-09-07T18:44:14+03 #actor/migration migrated source=".changes/2026-08-15-command-autocomplete.md"

### act02
- 2026-09-07T18:44:14+03 #actor/migration migrated source=".changes/2026-08-15-version-sources.md"
- 2026-09-07T18:44:14+03 #actor/actor01 closed reason="implemented update as fetch compatibility alias"

### act25
- 2026-11-14T22:39:02+02 #actor/actor01 started duration="PT1H" expires-unix="1794692342"

### act26
- 2026-11-15T10:48:33+02 #actor/actor01 created title="Explain install ownership collisions and lock failures with actionable recovery guidance"
- 2026-11-15T11:33:34+02 #actor/actor01 closed reason="Ownership errors now explain source identity, force semantics, exact replacement commands, removal scope and keeping both packages. Lock errors explain wait/recovery and PID reuse uncertainty. Full autotest suite passes including diagnostic assertions."

### act27
- 2026-11-28T21:00:57+02 #actor/actor01 created title="Fix direct local source install from git repo with unborn HEAD and Windows SHELL path detection"
- 2026-11-28T21:01:02+02 #actor/actor01 closed reason="Commit 12dd0b5. localGitSourceInfo now verifies HEAD^{commit} and falls back to file mtime+hash versioning when a repo has no commits (rbang.rs install failed with 'git rev-parse HEAD ... ambiguous argument'). Added shellNameFromPath so Windows SHELL values (backslash separators, .exe suffix) resolve to bash. Verified install of rbang.rs from an uncommitted repo in isolated HOME; deno check unchanged (existing diagnostics only)."

### act28
- 2026-11-28T21:07:13+02 #actor/actor01 created title="Add Scoop-style Windows .exe shim launcher with .shim metadata for sidecar DLLs, cwd, env, and arguments"
- 2026-11-30T12:19:56+02 #actor/actor01 added content="act28-add-scoop-style-windows-exe-shim-launcher-with-s.md"

### act29
- 2026-11-28T21:07:13+02 #actor/actor01 created title="Add Docker-backed Rust/source builds and fallback behind an explicit --approve-docker-build trust gate"

### act30
- 2026-11-28T21:07:14+02 #actor/actor01 created title="Extend direct HTTP/Git URL installs beyond single-file Rust and Deno scripts"

### act31
- 2026-11-28T21:07:14+02 #actor/actor01 created title="Persist approval records keyed by source URL, version, commit/hash, and build strategy"

### act32
- 2026-11-28T21:07:14+02 #actor/actor01 created title="Add dry-run output for PATH configuration and removal"

### act33
- 2026-11-28T21:07:15+02 #actor/actor01 created title="Add automated tests for PATH config strategies and Windows registry updates"

### act34
- 2026-11-28T21:07:15+02 #actor/actor01 created title="Improve archive auto-detection for tar.gz and zip"
- 2026-11-30T12:19:55+02 #actor/actor01 added content="act34-improve-archive-auto-detection-for-tar-gz-and-zi.md"

### act35
- 2026-11-28T21:07:15+02 #actor/actor01 created title="Add Scoop-style hash checking for downloads"
- 2026-11-30T12:19:54+02 #actor/actor01 added content="act35-add-scoop-style-hash-checking-for-downloads.md"
- 2026-11-30T12:25:56+02 #actor/actor01 closed reason="sha256 pinning for single-url and multi-archive downloads, verified on fresh and cached files; mismatch removes the cache entry; recorded as downloadSha256 in provenance; covered by the archives autotest"

### act36
- 2026-11-28T21:07:15+02 #actor/actor01 created title="Show signature and checksum details in info for binary and source installs"

### act37
- 2026-11-28T21:07:16+02 #actor/actor01 created title="Explore URL-first package conventions so buckets shrink to catalogs and overrides"

### act38
- 2026-11-28T21:07:16+02 #actor/actor01 created title="Support distributed community buckets"

### act39
- 2026-11-28T21:07:16+02 #actor/actor01 created title="Add automated tests and CI integration"

### act40
- 2026-11-28T21:07:17+02 #actor/actor01 created title="Add more modern tools for Synology: gdu, bat, iotop, ripgrep, ag, duf, fzf, plocate, zstd"

### act41
- 2026-11-28T21:07:17+02 #actor/actor01 created title="Add opt-in SCOOPIX_XDG=1 layout mapping Scoopix directories to XDG base directories"

### act42
- 2026-11-28T21:07:28+02 #actor/actor01 created title="Add live source installs that rebuild Rust and delegate scripts when the source changes"

### act43
- 2026-11-28T21:09:51+02 #actor/actor01 created title="Show live source mode in install output and list, and switch mode on reinstall"
- 2026-11-28T21:09:52+02 #actor/actor01 closed reason="Commit a5afb40. linkAppBinaries and the already-installed path print (live: <source>); list shows ', live' from provenance sourceMode. Reinstalling the same version with or without --live now updates sourceMode instead of keeping stale provenance. Verified in isolated HOME: snapshot install, --live reinstall, list, plain reinstall, list, and fresh --live build."

### act44
- 2026-11-28T21:17:58+02 #actor/actor01 created title="Fix list --all to include local installs and mark only the installed owner; make --full show install sources"
- 2026-11-28T21:17:59+02 #actor/actor01 closed reason="Commit 3f320ee. list --all appends installed apps whose owner (local/*, source URL) is not in a bucket and no longer marks main/rtee or dev/sudo installed when dev/rtee or main/sudo own them. --full previously produced identical output; it now appends (source: file|URL|git repo path). Verified on real HOME output; autotest list-semantics and full autotest pass; deno check unchanged at 19 existing errors."

### act45
- 2026-11-28T21:25:45+02 #actor/actor01 created title="Rename bucketless install owner from local/source to direct; show bucket manifest source in list --full when provenance is missing"
- 2026-11-28T21:25:46+02 #actor/actor01 closed reason="Commit aec8f78. Owner prefix direct replaces local (files) and source (URLs); remote-vs-local now uses a directRemote flag instead of the bucket name. normalizeOwner maps legacy owners in user specs and rewrites app state, shim state, and saved-versions keys on read, with no separate migrate command. bucket add refuses direct/local/source. list --full shows the manifest url with ', from bucket manifest' when an install has no provenance (main/sudo). Verified in isolated HOME: legacy local/rbang state listed as direct/rbang and rewritten, pin/unpin/uninstall via local/rbang, legacy saved-versions key migrated, reserved bucket name refused. Full autotest passes; deno check unchanged at 19 existing errors."

### act46
- 2026-11-28T21:27:54+02 #actor/actor01 created title="Show list --full as aligned blocks with version, flags, description, and source"
- 2026-11-28T21:27:55+02 #actor/actor01 closed reason="Commit fdd549e. list rows are now gathered as AppListRow and rendered either as the unchanged one-line form or, with --full, as aligned blocks; manifest-derived sources are marked (from bucket manifest) and catalog-only apps show their bucket version flagged available. Installed listing sorted by id. Verified list, list --full, list --all --full on real HOME; full autotest passes; deno check at 18 errors (one fewer than before)."

### act47
- 2026-11-28T21:31:14+02 #actor/actor01 created title="Show list as command, bucket/name:version, and @ [live:]source columns"
- 2026-11-28T21:31:14+02 #actor/actor01 closed reason="Commit 59bb13c. Rows render as aligned columns: command names from shim state (extensions stripped, deduped), bucket/name:version, and '@ [live:]source' (bucket manifest fallback marked) or 'available - description' for catalog apps; --full adds description and provides lines. Installed apps sorted by command name. Autotest list assertions updated to the new format; full autotest passes; deno check at 18 existing errors. README documents the format."

### act48
- 2026-11-29T15:55:23+02 #actor/actor01 created title="Add self-contained MSYS2 rsync+ssh package to the main bucket with a matching RSYNC_RSH default"
- 2026-11-29T16:11:09+02 #actor/actor01 closed reason="Commit 326088a. main/rsync bundles MSYS2 rsync 3.5.2-2 + openssh 10.6p2-2 + msys2-runtime 3.6.12-1 and 14 library packages (17 pinned sha256 archives, dependency closure from msys.db reduced by walking PE imports of rsync.exe and ssh.exe). Files land in <version>/usr/bin with etc/fstab (/c/ paths, /tmp=usertemp) and etc/nsswitch.conf (db_home: env windows). Launchers rsync/rsync.cmd/ssh-msys/ssh-msys.cmd run the real exe by full path: symlinked exes failed with 0xC0000135 (DLL search uses the link dir) and a launcher next to rsync.exe was shadowed by MSYS exe-suffix lookup. RSYNC_RSH is defaulted to the bundled ssh and passed as --rsh because Git Bash (Git's msys-2.0.dll) does not pass the environment to the MSYS2 build. Verified in isolated HOME: install + healthcheck, Git Bash and PowerShell with Git off PATH, default ssh / own RSYNC_RSH / -e precedence via rsync -vv, local copies with /c/ and relative paths, ssh finds ~/.ssh. Autotest archives covers sha mismatch, keep, files, launchers, env, envArgs; full autotest passes; deno check unchanged at 18. Windows x86_64 only (MSYS2 msys repo)."

### act49
- 2026-11-29T17:25:53+02 #actor/actor01 created title="Show PATH shadowing and hash -r hint after install"
- 2026-11-29T17:25:53+02 #actor/actor01 closed reason="Commit df3f5da. printShadowedCommandHints scans PATH (with .exe/.cmd/.bat/.ps1 on Windows) for each linked command, skipping the scoopix bin; prints a hash -r hint when scoopix comes first and a shadowing note when another dir comes first. Wired into fresh install, relink, already-installed, and Deno installs. Verified with scoop shims after and before the scoopix bin on PATH; full autotest passes; deno check unchanged at 18."

### act50
- 2026-11-29T17:43:43+02 #actor/actor01 created title="Resolve ssh and ssh-msys inside rsync -e to the bundled ssh"
- 2026-11-29T17:43:44+02 #actor/actor01 closed reason="Commit 630f91a. rsync -e 'ssh-msys ...' failed (Failed to exec ssh-msys): rsync receives PATH but the bundle was not on it and scoopix ssh-msys is an sh/cmd launcher. Added manifest aliases (ssh-msys.exe copy of ssh.exe) and pathPrepend ({archiveBin} first on PATH in the rsync sh and cmd launchers). Verified fresh install: -e 'ssh -p 5022 -V' and -e 'ssh-msys -p 5022 -V' print the bundled OpenSSH_10.6p2 from Git Bash and from PowerShell with Windows OpenSSH on PATH; the shell's own ssh is unchanged. Archives autotest extended; full autotest passes; deno check unchanged at 18."

### act51
- 2026-11-29T17:45:19+02 #actor/actor01 created title="Explain in the rsync manifest why it bundles its own ssh, and print manifest notes after install"
- 2026-11-29T17:45:20+02 #actor/actor01 closed reason="Commit 6010b62. rsync notes rewritten as six lines (bundle contents, why rsync needs a same-runtime ssh, default, -e with ssh or ssh-msys, full path needed without the bundle, ssh-msys in any shell and /c/ paths). printPackageNotes shows notes after a fresh install. Verified reinstall output and -e 'ssh-msys -p 5022 -V' -> bundled OpenSSH_10.6p2; full autotest passes; deno check unchanged at 18."

### act52
- 2026-11-29T17:48:27+02 #actor/actor01 created title="Fix reinstall for packages without versionsFinder"
- 2026-11-29T17:48:27+02 #actor/actor01 closed reason="Commit 84db224. installApp skips versionsFinder discovery when the requested version equals the manifest version. Verified scoopix reinstall rsync on the real install (main/rsync 3.5.2-2): launchers regenerated with PATH prepend and ssh-msys.exe; -e 'ssh -p 5022 -V' and -e 'ssh-msys -p 5022 -V' print the bundled OpenSSH_10.6p2. Full autotest passes; deno check unchanged at 18."

### act53
- 2026-11-30T12:37:58+02 #actor/actor01 created title="Add bucket autoupdate for daily manifest version bumps with commit and push"
- 2026-11-30T12:37:58+02 #actor/actor01 closed reason="bucket autoupdate [bucket|bucket/app] with --dry-run, --no-commit, --no-push; per-app commits, push with warning on refusal, url existence check, sha256 refresh, in-place text edit; autotest bucket-autoupdate"

### act54
- 2026-11-30T17:43:41+02 #actor/actor01 created title="Make ssh-msys startable by native Windows launchers such as rtee"
- 2026-11-30T17:43:41+02 #actor/actor01 moved parent="act28"
- 2026-11-30T17:46:09+02 #actor/actor01 updated title="Bug: rtee ssh-msys fails with os error 3 because ssh-msys is a sh launcher behind MSYS links"

### act55
- 2026-11-30T19:00:08+02 #actor/actor01 created title="Strip debuginfo from rustc-built Rust installs"
- 2026-11-30T19:00:09+02 #actor/actor01 closed reason="rustcArgsFor adds -C strip=debuginfo after -O; remote-rust autotest passes"

### act56
- 2026-11-30T19:48:37+02 #actor/actor01 created title="Include commit time in git-derived versions, same as rbang"
- 2026-11-30T19:48:38+02 #actor/actor01 closed reason="git-derived versions use --date=format:%Y%m%dT%H%M%S in local, remote git and git-log discovery; rbang installed via scoopix, rbang build and dev-autoupdate all print 0.1.0-20261130T194745.8.main.g5e89e31.hab4c8fea845e; full autotest passes"

### act57
- 2026-11-30T19:54:22+02 #actor/actor01 created title="Version timestamps in UTC, mtime for uncommitted edits, builder id in SCRIPT_VERSION"
- 2026-11-30T19:54:22+02 #actor/actor01 closed reason="gitCommitUtc for commit times; prepareLocalSource uses mtime when git status reports the file; rustc builds get SCRIPT_VERSION=<version>+scoopix; rbang via scoopix, rbang build and dev-autoupdate show the same version with +scoopix/+rbang/+rustc; full autotest passes"

### act58
- 2026-11-30T20:01:04+02 #actor/actor01 created title="Pass commit, repo, source and build details to Rust builds"
- 2026-11-30T20:01:05+02 #actor/actor01 closed reason="buildRustWithLocalRustc sets SCRIPT_COMMIT_*, SCRIPT_REPO, SCRIPT_SOURCE, SCRIPT_BUILD_* and restores the environment after; commit body and origin remote read in git info; rbang --about via scoopix matches rbang builds; full autotest passes"

### act59
- 2026-11-30T20:11:44+02 #actor/actor01 created title="Install Rust scripts with //DEPS (rbang scripts) by building them with cargo"
- 2026-11-30T20:27:23+02 #actor/actor01 closed reason="rbang scripts install through rbang (act61); live follow-up recorded as subact"

### act60
- 2026-11-30T20:12:12+02 #actor/actor01 created title="Accept MSYS /d/... paths for local sources and buckets on Windows"
- 2026-11-30T20:12:13+02 #actor/actor01 closed reason="nativeLocalPath converts /d/x and /cygdrive/d/x to D:/x for install and bucket add; missing local .rs reports not found; commit b668286"

### act61
- 2026-11-30T20:14:33+02 #actor/actor01 created title="Plan: install //DEPS scripts by delegating to rbang (route, version, export exe, live, trust)"
- 2026-11-30T20:14:33+02 #actor/actor01 moved parent="act59"
- 2026-11-30T20:15:05+02 #actor/actor01 added content="act61-plan-install-deps-scripts-by-delegating-to-rbang.md"
- 2026-11-30T20:27:23+02 #actor/actor01 closed reason="implemented: isRbangScript routing, rbangInfo (missing/old rbang errors), buildRustWithRbang via RBANG_BUILDER=scoopix rbang export exe, version from rbang info tools, main/rbang bucket entry, rbang-detect autotest; ownurls.rs installs, ownurls --version = folder version + '+scoopix'. Live via rbang run not done yet (follow-up)"

### act62
- 2026-11-30T20:14:33+02 #actor/actor01 created title="## Recommended plan (2026-11-30)"
- 2026-11-30T20:15:05+02 #actor/actor01 deleted reason="duplicate created by mistake; the plan lives in act61 under act59"

### act63
- 2026-11-30T20:22:36+02 #actor/actor01 created title="rbang prerequisites ready (rbang 014f581, rbang act13): info tools version/inputs, export exe, RBANG_BUILDER, MSYS paths"
- 2026-11-30T20:22:36+02 #actor/actor01 moved parent="act61"
- 2026-11-30T20:22:36+02 #actor/actor01 closed reason="Done in rbang 014f581: rbang info tools <src> gives version and inputs; RBANG_BUILDER=scoopix rbang export exe -O <apps>/<name>/<version>/bin/<name>.exe <src> builds and copies untracked; /d/... paths accepted. Verified with ownurls.rs: --version = info version + '+scoopix'"

### act64
- 2026-11-30T20:27:23+02 #actor/actor01 created title="Live installs of rbang scripts run rbang run <source> (edit and run without upgrade)"
- 2026-11-30T20:27:23+02 #actor/actor01 moved parent="act59"

### act65
- 2026-11-30T21:07:15+02 #actor/actor01 created title="Autoupdate commits use Conventional Commits: chore(<app>): update to <version>"
- 2026-11-30T21:07:15+02 #actor/actor01 closed reason="bucketAutoupdate commits chore(<app>): update to <version>; autotest asserts it; README updated"

### act66
- 2026-12-01T11:21:41+02 #actor/actor01 created title="Add shortcut and autostart commands for per-user Start menu and login entries"
- 2026-12-01T11:21:42+02 #actor/actor01 closed reason="scoopix shortcut|autostart [app] with --remove, --command, --args; Windows .lnk via WScript.Shell, XDG .desktop elsewhere; uninstall removes them; autotest desktop-entries"

### act67
- 2026-12-01T11:32:01+02 #actor/actor01 created title="Suggest the command for a mistyped one instead of looking it up as an app"
- 2026-12-01T11:32:01+02 #actor/actor01 closed reason="root action checks closestCommandName before the app-script fallback; commit b027909"

### act68
- 2026-12-01T11:37:13+02 #actor/actor01 created title="Create the Start menu entry by default for desktop apps and keep entries across reinstall"
- 2026-12-01T11:37:13+02 #actor/actor01 closed reason="exeHasIcon PE check; install --shortcut/--no-shortcut/--autostart; desktop-entries.json prefs; autostart suggested; autotest desktop-entries; commit 5ddbcd4"

### act69
- 2026-12-01T11:43:55+02 #actor/actor01 created title="Start console desktop apps from shortcuts through a windowless app-w.exe twin"
- 2026-12-01T11:43:56+02 #actor/actor01 closed reason="ensureWindowlessTwin patches PE subsystem 3->2 into <app>w.exe in linkAppBinaries and before writing entries; verified ownurlsw.exe runs (--version, exit 0) and the Start menu .lnk targets it; synthetic-PE autotest; commit 5cb5bbc"

### act70
- 2026-12-01T11:51:13+02 #actor/actor01 created title="Put the windowless app-w.exe twin on PATH next to the console command"
- 2026-12-01T11:51:13+02 #actor/actor01 closed reason="linkWindowlessTwin in linkAppBinaries; verified ownurlsw on PATH after reinstall; commit 1ba1055"

### act71
- 2026-12-01T12:04:59+02 #actor/actor01 created title="Replace the windowless <app>w.exe twin with a single console exe using consoleAllocationPolicy=detached on Windows 11"

### act72
- 2026-12-01T12:07:47+02 #actor/actor01 created title="Make reinstall accept the same spec as install (source paths and URLs)"

### act73
- 2026-12-01T12:41:33+02 #actor/actor01 created title="Write Medium articles about scoopix, in the style of the skills CLI guide"

### act74
- 2026-12-01T12:47:40+02 #actor/actor01 created title="Keep the live source mode on reinstall and upgrade; reinstall --live/--no-live"
- 2026-12-01T12:47:49+02 #actor/actor01 closed reason="reinstallApp and upgradeDirectLocalSource pass live: opts.live ?? recorded sourceMode; reinstall gained --live/--no-live; verified on ownurls (keep, --no-live, --live); commit 03acbe1"

### act75
- 2026-12-06T15:45:46+02 #actor/actor01 created title="build Go tools from source (local go, --approve-go-build), first ipatool-src"

### act76
- 2026-12-20T15:45:32+02 #actor/actor01 created title="Add simplex to the raisercostin scoop bucket"
- 2026-12-20T16:24:49+02 #actor/actor01 closed reason="done: raiser-scoop-bucket bucket/simplex.json 7.1.10 (3ea3c7b), tested install, launch, uninstall"

### act77
- 2026-12-20T15:50:18+02 #actor/actor01 created title="Install Windows .msi packages, from a bucket entry or a bare url/file"
- 2026-12-20T15:50:25+02 #actor/actor01 closed reason="done: extract msi, bare .msi url/file installs, main/simplex; follow-up in subact"

### act78
- 2026-12-20T15:50:25+02 #actor/actor01 created title="Say when a bare .msi url install is pinned and a bucket entry could upgrade it"
- 2026-12-20T15:50:25+02 #actor/actor01 moved parent="act77"

### act79
- 2026-12-20T15:58:25+02 #actor/actor01 created title="Choose what install does when a command name is already on PATH"
- 2026-12-20T15:58:33+02 #actor/actor01 closed reason="done: --on-collision warn|fail|alias, --alias, autotest path-collisions"

### act80
- 2026-12-20T16:24:47+02 #actor/actor01 created title="Three ways to install: bucket, bucketless (peer to peer), bucket plus upstream updates"
- 2026-12-20T16:24:56+02 #actor/actor01 closed reason="done: README three ways, GitHub release bucketless upgrade, sha256 pin fix"

### act81
- 2026-12-20T16:24:49+02 #actor/actor01 created title="Keep app data with the install (Scoop persist) for apps like SimpleX"

### act82
- 2026-12-20T16:28:21+02 #actor/actor01 created title="README quick start: Deno, then one line; what main installs today"
- 2026-12-20T16:28:26+02 #actor/actor01 closed reason="done"

## Graph

| Relation | From | To |
| --- | --- | --- |
| `contains` | `act28` | `act54` |
| `contains` | `act59` | `act61` |
| `contains` | `act59` | `act64` |
| `contains` | `act61` | `act63` |
| `contains` | `act77` | `act78` |

```mermaid
flowchart LR
  act28["act28 Add Scoop-style Windows .exe shim launcher with .shim metadata for sidecar DLLs, cwd, env, and arguments"]
  act54["act54 Bug: rtee ssh-msys fails with os error 3 because ssh-msys is a sh launcher behind MSYS links"]
  act59["act59 Install Rust scripts with //DEPS (rbang scripts) by building them with cargo"]
  act61["act61 Plan: install //DEPS scripts by delegating to rbang (route, version, export exe, live, trust)"]
  act63["act63 rbang prerequisites ready (rbang 014f581, rbang act13): info tools version/inputs, export exe, RBANG_BUILDER, MSYS paths"]
  act64["act64 Live installs of rbang scripts run rbang run <source> (edit and run without upgrade)"]
  act77["act77 Install Windows .msi packages, from a bucket entry or a bare url/file"]
  act78["act78 Say when a bare .msi url install is pinned and a bucket entry could upgrade it"]
  act28 -->|contains| act54
  act59 -->|contains| act61
  act59 -->|contains| act64
  act61 -->|contains| act63
  act77 -->|contains| act78
```
