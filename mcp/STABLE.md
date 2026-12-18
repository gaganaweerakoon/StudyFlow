StudyFlow 2.1.4 for Windows x64 adds an optional ChatGPT MCP connection. StudyFlow still works offline. The connection is off by default.

- Update from **Settings → Updates & About → Check for updates** or download **StudyFlow-Offline_2.1.4_x64-setup.exe**. Back up your workspace before updating.
- Open **Settings → Advanced → ChatGPT MCP → View screenshot guide**. The bundled relay accounts for the larger download. Online use needs a trusted public HTTPS address forwarding to port 43180. Keep port 43181 private.
- Each new connection starts read-only with private notes hidden. Approve additional permissions individually. Disconnect to reset them.

The optional ChatGPT integration remains a preview. A native Windows test client verified authorization, live edits and SQLite persistence across restarts. A live ChatGPT account connection remains unverified.

Already installed the 2.1.4 MCP preview? This release uses the same installer bytes, so you do not need to reinstall. The Tauri updater signature and SHA-256 checksums are included. Windows may show an unknown publisher.

[Setup and troubleshooting](https://github.com/gaganaweerakoon/StudyFlow/blob/v2.1.4/mcp/README.md) · [Capabilities](https://github.com/gaganaweerakoon/StudyFlow/blob/v2.1.4/mcp/CAPABILITIES.md)
