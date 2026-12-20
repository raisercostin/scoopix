Install Windows .msi packages, from a bucket entry or a bare url/file
User request (verbatim, 2026-12-11):
> add to scoopix an installer for https://github.com/simplex-chat/simplex-chat/releases/download/v7.1.7/simplex-desktop-windows-x86_64.msi . i want to be able to do also scoopix install https://github.com/simplex-chat/simplex-chat/releases/download/v7.1.7/simplex-desktop-windows-x86_64.msi and do the operations are normally done by scoop.

Done:
- `extract: "msi"` for bucket entries: `msiexec /a <file> /qn TARGETDIR=<temp>` (Scoop's way: unpack, never install), then the usual extractRoot/bin copy. The package copy msiexec leaves in the target is removed. Exit 112 (disk full, Windows Installer also needs the system drive) and 1620 (bad package) get a hint.
- `scoopix install <url or file>.msi` (installDirectMsi): downloads into cache/msi/<url-hash>-<name>, reads ProductName/ProductVersion via WindowsInstaller COM, name = slug(ProductName) or --name, version = ProductVersion or the url version. pickMainExe picks the shallowest non-helper exe, and its folder becomes <version>/bin. Shim named after the app; owner direct/<name>; provenance records the url, directSourceUrl, downloadSha256, the msi properties and bin. A desktop app gets the Start menu entry (installApp returns the name for restoreDesktopEntries).
- main/simplex 7.1.7 (sha256 d5b75171…, extractRoot SimpleX, bin SimpleX.exe, shim simplex, github-releases versionsFinder).
- Tested: bare url install, re-run says Already installed, starts through the shim, uninstall removes folder, shim and .lnk; dev/simplex install from the bucket entry. Unit checks in autotest desktop-entries (msiAppIdentity, pickMainExe). Full autotest passes.

Known limitation (note from a side agent, 2026-12-20, user asked to add it here):
> SimpleX installed from the bare .msi link is pinned to version 7.1.7, so `scoopix upgrade simplex` will never find a newer release.
> - The link includes the version number (`.../download/v7.1.7/...`). scoopix saves that link and reuses it for upgrades and reinstalls.
> - So `scoopix upgrade simplex` downloads that same 7.1.7 file again and reports nothing new, even after SimpleX publishes 7.2.
> - Only a bucket entry such as `main/simplex` can look up newer releases on GitHub.
> - Once the bucket entry exists, reinstall SimpleX from the bucket so upgrades work. SimpleX chats and settings are probably stored outside the app folder, so switching should keep them, but that hasn't been checked.
Possible follow-up: when a bare url install matches a bucket entry's url, say so (or install the bucket entry); `upgrade` of a direct url app could say it is pinned.
Related: act76 (simplex in the raisercostin scoop bucket).

Fix (2026-12-20, ba9fada): the symlink shim failed from Git Bash with Error opening "C:\Users\raiser\.scoopix\bin\app\simplex.cfg" (the jpackage launcher looks next to the path it was started from; my first test went through ShellExecute, which resolved the link). .msi apps now get sh + .cmd launchers, and the Start menu entry runs the program recorded in provenance.bin. Tested from Git Bash and cmd, bucket and bare url.
