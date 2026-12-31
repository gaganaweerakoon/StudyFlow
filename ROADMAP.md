# StudyFlow roadmap

## Planned after 2.4.0

### Smaller Windows updates

[Track differential updates in #165](https://github.com/gaganaweerakoon/StudyFlow/issues/165)

StudyFlow 2.4.0 uses the signed full installer. A future full update will introduce the patch engine and establish a verified local baseline. Compatible minor and patch updates should then download only changes, even when people skip versions. Fresh installs and major upgrades will keep using the full installer.

- Compare patches for installed executables and compressed installers across real releases. The [earlier installer experiment](tests/windows-updater/README.md) saved less than 1%. Measure actual transfers before promising savings.
- Publish efficient patches and signed metadata automatically through GitHub Releases. Verify the exact installed build, patch and reconstructed app. Support interrupted downloads and automatic rollback after a failed install or startup.
- Show actual sizes, savings and progress in Settings. If a patch fails or is unavailable, show the full download size and wait for explicit approval.
- Test legacy migration, tampering, skipped versions, low disk space and recovery with populated workspaces before rollout.

## Related plans

- [Pip development roadmap](docs/pip/ROADMAP.md)
