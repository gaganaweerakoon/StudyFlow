# Windows publisher signing

StudyFlow Offline always requires the pinned Tauri update key for releases. The detached signature protects the app's update download. Windows verifies publisher identity separately, using Authenticode signatures embedded in the app and NSIS installer. Signing cannot guarantee a SmartScreen reputation outcome for a new file.

The manual release workflow supports a separate public-trust Azure Artifact Signing profile. This requires an approved publisher identity and an app registration with signing rights limited to the chosen profile. Configure these GitHub Actions variables together when that identity is available.

| Variable | Value |
| --- | --- |
| WINDOWS_SIGNING_ENDPOINT | Regional HTTPS endpoint of the signing account |
| WINDOWS_SIGNING_ACCOUNT | Artifact Signing account name |
| WINDOWS_SIGNING_PROFILE | Approved public-trust certificate profile |
| WINDOWS_SIGNING_CLI_VERSION | Exact reviewed numeric version of artifact-signing-cli |

Set WINDOWS_AZURE_TENANT_ID, WINDOWS_AZURE_CLIENT_ID and WINDOWS_AZURE_CLIENT_SECRET as Actions secrets. Keep publisher keys in the signing service. Never paste private keys into the repository or chat. Leave the existing TAURI_SIGNING credentials unchanged.

For a manual publish on main, Tauri calls the signer before producing updater artifacts. When configured, both executable signatures must be valid and timestamped before publication. Partial configuration stops the release. With no publisher settings the workflow records the actual Authenticode status and continues with the existing mandatory Tauri release signature.

See [Tauri Windows signing](https://v2.tauri.app/distribute/sign/windows/) and [Microsoft SmartScreen reputation](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation).
