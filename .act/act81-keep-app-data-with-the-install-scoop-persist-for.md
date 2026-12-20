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
