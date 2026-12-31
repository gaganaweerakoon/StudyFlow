# StudyFlow roadmap

## In review for 2.5.0

### Smaller Windows updates

[Track differential updates in #165](https://github.com/gaganaweerakoon/StudyFlow/issues/165) · [Implementation and test evidence](docs/windows-updates/README.md)

The first full update installs the engine. Future compatible Windows x64 updates can download one signed-manifest patch directly from the installed build. Settings compares the transfer with the full installer and asks before recovery. Five historical comparisons saved 68.3–86.6% of the full payload.

Before rollout, verify the signed candidate against the legacy migration matrix. After rollout, validate a real published patch from the first enrolled build. Keep full installers available for fresh installs, major upgrades and recovery.

## Related plans

- [Pip development roadmap](docs/pip/ROADMAP.md)
