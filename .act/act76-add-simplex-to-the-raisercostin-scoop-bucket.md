Add simplex to the raisercostin scoop bucket
Not to implement yet: this records the idea.

User request (verbatim, 2026-12-20):
> add an act to also create a scoop raisercostin bucket install

Context: the scoopix side is `scoopix install <url>.msi` and a `main/simplex` entry (same day).

What to add in D:\home\raiser\work\raiser-scoop-bucket (bucket/simplex.json):
- url https://github.com/simplex-chat/simplex-chat/releases/download/v7.1.7/simplex-desktop-windows-x86_64.msi
- hash sha256 d5b7517120522af7d742ccab051a06cb7f1dd0b3e657f024c339ed6bd984b995 (checked 2026-12-20)
- extract_dir "SimpleX" (msiexec /a puts the app in SimpleX\: SimpleX.exe, app\, runtime\; about 417 MB)
- bin [["SimpleX.exe", "simplex"]], shortcuts [["SimpleX.exe", "SimpleX"]]
- checkver github https://github.com/simplex-chat/simplex-chat, autoupdate url with $version
- persist: check where SimpleX keeps its data (likely %APPDATA%\SimpleX, outside the app dir, so nothing to persist)
- test with `scoop install raisercostin/simplex` and `scoop uninstall simplex`; commit and push there.
