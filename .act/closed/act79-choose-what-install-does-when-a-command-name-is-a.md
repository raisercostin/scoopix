Choose what install does when a command name is already on PATH
User request (verbatim, 2026-12-20):
> also add in scoopix a test for when a command already exists and will be collisions in path. in that case i should have some options: like duplicate is just warned(default) , or is not allowed (so install fail), or allowed, warned but also an alias must be given

Done:
- `--on-collision warn|fail|alias` on install, default from SCOOPIX_ON_COLLISION, else warn.
  - warn: install, note the other command (unchanged behavior).
  - fail: refuse before anything is downloaded; suggests --as / --shim-prefix.
  - alias: install only with `--alias <name>`; both names are linked and a warning says so.
- `--alias <name>`: a second shim for the main command (launcher pairs get alias + alias.cmd; an .exe keeps .exe on Windows). It is recorded in provenance.aliases and kept by reinstall/upgrade; uninstall removes it. An alias that is itself on PATH is refused.
- findPathCollisions is shared with the post-install notes (printShadowedCommandHints). Applied to bucket installs, .msi installs and Deno source installs.
- autotest path-collisions: fake `clash` on PATH; fail and alias-without-alias install nothing; alias installs clash + clash2 (same target, recorded); reinstall keeps the alias; uninstall removes both; unknown policy and colliding alias are rejected. Full autotest passes.
