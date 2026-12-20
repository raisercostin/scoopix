Three ways to install: bucket, bucketless (peer to peer), bucket plus upstream updates
User request (verbatim, 2026-12-20):
> i would also like to upgrade even if i installed from msi. the ideea (add to an act and in readme) is that there are some ways to install: with bucket (that needs work on maintaining the bucket) or p2p that exports that to each installer. there is also a third bucket+more updates (outside of maintainance)

Done:
- README "Three ways to install and keep an app current": bucket (maintainer bumps and pins, `bucket autoupdate`), bucketless/p2p (each installer finds updates), bucket plus upstream updates (the default: versionsFinder beyond the bucket's version).
- Bucketless upgrade: githubReleaseAssetUrl. For a github.com/<o>/<r>/releases/download/<tag>/<file> url, upgrade takes the same asset from the latest release (or the release of app@version), with the version in the file name replaced. The new url becomes directSourceUrl. Tested: SimpleX from the v7.1.7 .msi url, `scoopix upgrade simplex` -> 7.1.10.
- Fix: a version found upstream kept the bucket version's sha256 and would fail the check. replaceVersionInValue(..., dropPins) now drops the pin for install/upgrade (not for bucket autoupdate, which re-hashes). The download hash is always recorded (downloadSha256, plus downloadPinned: false when not pinned).
- main/simplex bumped to 7.1.10.
Not done: bucketless upgrade for urls that are not GitHub release downloads (they stay pinned to the file they name).
