# StudyFlow for Android

`main` is the source for the standard Android app. The installed package is
`io.github.gaganaweerakoon.studyflow.direct`. The Android version code is
independent of the Windows version and of builds with other package names.

## Updating the standard app

Use **Settings → Updates & About**. The updater checks the app ID, version,
download digest and installed signing certificate. Approve the Android update
prompt to keep the existing private workspace. If Android refuses the update,
keep the installed app and export a backup before troubleshooting. Uninstalling
or clearing app storage can erase local work.

### One-time migration from earlier signatures

The published `android-v6` and `android-v10` APKs both display **2.2.1** and
use the same package ID. Their signing certificates differ and build 10 has
no signing lineage connecting them. Android cannot upgrade build 6 in place.
The two builds cannot coexist in the same installation either. The owner-approved
permanent production signer starts at standard build 11 and differs from both
earlier certificates. Build 11 deliberately retains the standard package ID.
Neither build 6 nor build 10 can update to it in place. A separate Recovery
installation must also transfer its data; no new Recovery or preview app is
distributed.

Do not uninstall any existing installation until its exported phone backup has
been independently verified. Test a restore on a second device or disposable
emulator, retain separate backups of all devices, and reconcile unsynced work.
Only after verification may the owner choose to replace the old standard
installation. Future standard builds must upgrade build 11 in place using the
permanent certificate. The first migration is not evidence of in-place upgrade
compatibility with older certificates.

**Keep the old app installed until the migration is verified.** Follow the JSON steps below and verify the backup
in the standard app on a second device before considering any change to the
original installation. Keep an independent copy of the exported file.
A phone backup does not include all device settings or pending transfers.

## Moving from a separate installation

Android keeps each package's files private. A separate installation cannot
upgrade the standard app in place. Skip these steps only if the installed standard app already uses the permanent signer.

1. Finish running timers and resolve pending sync changes. In the old app,
   open **Settings → Data & Backup → Phone backup (JSON) → Export backup**.
   Save the file somewhere private outside the app. It contains unencrypted
   notes, attachments and conversations.
2. If the standard app has data too, export a separate JSON backup there first.
   **Restore replaces the destination workspace. It does not combine two
   workspaces.** If both contain work you need, keep both until you have
   reconciled the records. The SQLite export omits some local data.
3. In the standard app, choose **Restore phone backup**, select the JSON file
   and review the counts. Cancel if anything looks wrong. Confirm replacement
   only when ready. The app saves a local safety copy first and cancels the
   restore if the copy fails.
4. Reopen offline. Check tasks, notes and attachments, drafts, flashcards,
   history and profile. To undo, use **Local backups → Restore backup**.
   Keep the source app and both exported files until you have verified the result.
5. Recheck notification permissions and pairing separately. The JSON file
   does not transfer Android permissions, device credentials or the sync journal.
   Review any first PC import carefully because it can replace the phone workspace.

## Building and checking an update

- Use the manual **Android release** workflow on `main`. The only distributable
  Android app is the standard `io.github.gaganaweerakoon.studyflow.direct`
  package. No Recovery, preview, debug or unsigned release assets. Debug builds
  are disposable CI fixtures only. The workflow never publishes a release.
- Configure the four signing secrets in the owner-approved, main-only
  `android-production-signing` GitHub Actions environment:
  `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEY_ALIAS`, `ANDROID_STORE_PASSWORD`
  and `ANDROID_KEY_PASSWORD`. Do not store keys in source, artifacts, logs,
  public releases, or chat. Keep an independent encrypted owner-held backup
  of the same keystore and credentials; periodically verify its public
  certificate locally against `android/release-signer.sha256`.
- The pipeline fails before assembly on missing secrets, a different
  certificate, or an unusable private key. It signs only with the pinned
  identity and verifies the signed package, certificate, alignment, minimum
  SDK and version against the app manifest. Never replace the pinned signer
  to make a failing build pass. A lost key requires explicit owner approval
  and a separate, verified data-migration plan; an incompatible APK cannot
  be offered as an update. Increase the versionCode beyond ALL published
  standard releases and match versionName to package.json.
- Before publishing any routine update, compare the signer against the
  previous standard APK. On a disposable Android device, populate the previous
  version offline, install the signed update in place without clearing data,
  force-stop and reopen twice. Check the workspace and pairing using
  [the native checklist](../tests/lan/VERIFY.md). For the one-time build 11
  migration only, verify rejection of an incompatible in-place install and
  then verify an exported synthetic backup restored into a clean disposable
  installation. Never use live student data or describe reinstall as an
  in-place update.
- Keep the asset named `StudyFlow-Android.apk` under `android-v{versionCode}`.
  Publish as a standard production Android release with latest=false so
  Windows remains the latest desktop download. No preview or Recovery labels. The direct updater checks the 40 most recent releases. Keep old
  assets intact. Update both Windows download links, both QR codes and the
  README together. Decode the QR codes and compare the published digest with
  the signed APK. The temporary pairing QR is separate.

## Storage regression test

Build `vite.android.config.ts` in the candidate checkout, the standard
`android-v10` and `android-v6` checkouts and the historical mobile checkout at
`222b40f`. Alternatively, use the extracted `assets` directories of the signed
APKs for the two standard releases. With Playwright Core and
Chromium available, run the following from the candidate checkout.

```sh
node tests/mobile/main-upgrade.mjs ../android-v10/android/build/web ../android-v6/android/build/web ../mobile/android/build/web
```

The test uses isolated Chromium profiles and synthetic records. It checks
in-place storage continuity, portable import, cancellation and rollback.
Android package installation and physical-device sync require separate checks.
