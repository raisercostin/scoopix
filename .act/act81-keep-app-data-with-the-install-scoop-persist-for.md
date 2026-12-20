Keep app data with the install (Scoop persist) for apps like SimpleX
Not to implement yet: needs a decision, because it moves real chats.

User request (verbatim, 2026-12-20):
> but following scoop philosophy shouldnt that installer have all chats in scoop?
> and also the scoopix?

Facts:
- SimpleX desktop keeps chats and settings in %APPDATA%\simplex, outside the app folder.
- Scoop `persist` only covers files inside the app folder: it keeps them in <scoop>\persist\<app> and links them back. Data in %APPDATA% is not persisted by most manifests.
- scoopix has no persist yet.

Options:
1. Junction: move %APPDATA%\simplex to <root>\persist\simplex and leave a junction at %APPDATA%\simplex (pre_install in the Scoop manifest; a `persist` entry with a junction target in scoopix). The app sees the same path; backups and moves of the scoop/scoopix root carry the chats. Risk: moving a live database (SimpleX must be closed), and uninstall must leave or restore the data.
2. An app option or environment variable for the data folder, if SimpleX has one (to check: the jpackage cfg, Java -D options, or a SimpleX setting).
3. Leave it in %APPDATA% (the current state), as most Scoop manifests do.
Before any move: back up %APPDATA%\simplex.

Findings (2026-12-20):
- SimpleX desktop (DesktopPlatform in common-desktop-*.jar) takes its data folder from the `AppData` environment variable plus `\simplex`. There is no setting or option for another folder; the jpackage cfg (app\simplex.cfg) has no data option either.
- An `AppData` override per app does not fit: Scoop `env_set` changes it for the whole user, and the Start menu entry runs SimpleX.exe directly, past any launcher.
- So the way for both is a junction: move %APPDATA%\simplex to the install's persist folder and leave a junction at %APPDATA%\simplex.
  - Scoop: pre_install moves it into $persist_dir and creates the junction; uninstaller removes only the junction (data stays in persist).
  - scoopix: a manifest field like `"persist": {"%APPDATA%\\simplex": "simplex"}` into ~/.scoopix/persist/simplex; uninstall removes the junction, keeps the data.
- Moving real chats: SimpleX must be closed, back up %APPDATA%\simplex first, and the chats live in one place only (scoopix on C:, about 1.4 GB free, or Scoop on D:).

Decision (user, 2026-12-20): "add it to an act. for now let's keep it like is" - data stays in %APPDATA%\simplex for now.
