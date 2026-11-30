## Bug: `rtee ssh-msys ...` fails with os error 3

Reported 2026-11-30, scoopix main/rsync 3.5.2-2, Windows 10, Git Bash.

### Command

    $ rtee ssh-msys namekis.com

### Actual

    ## 2026-11-30T15:40:00Z
    cmd> ssh-msys namekis.com
    exe> C:\Users\raiser\.scoopix\bin\rtee.exe
    Error: Os { code: 3, kind: NotFound, message: "The system cannot find the path specified." }

The same error occurs with `rtee /c/Users/raiser/.scoopix/apps/rsync/3.5.2-2/usr/bin/ssh.exe -V`.

### Expected

The bundled ssh starts, as `ssh-msys namekis.com` does when typed directly in Git Bash.

### Workaround (verified: `-V` prints OpenSSH_10.6p2, res 0)

    $ rtee ssh-msys.cmd namekis.com
    $ rtee 'C:/Users/raiser/.scoopix/apps/rsync/3.5.2-2/usr/bin/ssh.exe' namekis.com

### Cause

- `~/.scoopix/bin/ssh-msys` is an extensionless `#!/bin/sh` launcher (`exec 'C:/.../rsync/3.5.2-2/usr/bin/ssh.exe' "$@"`). Native programs (rtee, Rust `std::process::Command`, CreateProcess) cannot run a sh script; only `ssh-msys.cmd` is startable natively.
- The path goes through MSYS-style links (`bin/ssh-msys -> apps/rsync/current/bin/ssh-msys`, `current -> 3.5.2-2`) that native tools cannot follow: `rtk cat ~/.scoopix/apps/rsync/current/bin/ssh-msys` also fails with os error 3, while `.../3.5.2-2/bin/ssh-msys` is readable.
- act52's close reason says launchers were regenerated "with ssh-msys.exe", but the real `~/.scoopix/bin` has only `ssh-msys` and `ssh-msys.cmd`.

### Fix direction

Provide an `ssh-msys.exe` shim (act28), and make `current` and shims links Windows can follow (junctions or real symlinks). act28's path-conversion concern is about rsync reading `C:/x` as host `C`; ssh's `-i`/`-F` should accept `C:/x` under MSYS (verify).

### Acceptance

`rtee ssh-msys -V` and `rtee ssh-msys host cmd` work from PowerShell and Git Bash; `ssh-msys` still works in Git Bash; `rsync -e ssh-msys` is unchanged; the rsync-ssh-windows skill names the working native entry point.
