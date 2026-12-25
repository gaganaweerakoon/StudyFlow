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

### Build 6 requires a backup transfer

The published `android-v6` and `android-v10` APKs both display **2.2.1** and
use the same package ID. Their signing certificates differ and build 10 has
no signing lineage connecting them. Android cannot upgrade build 6 in place.
The two builds cannot coexist in the same installation either.

**Keep build 6 installed.** Follow the JSON steps below and verify the backup
in the standard app on a second device before considering any change to the
original installation. Keep an independent copy of the exported file.
A phone backup does not include all device settings or pending transfers.

## Moving from a separate installation

Android keeps each package's files private. A separate installation cannot
upgrade the standard app in place. Skip these steps if you already have the
standard app and want to keep its workspace.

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

- Use the manual **Android release** workflow on `main`. It assembles the
  release variant, checks the app ID and rejects debuggable packages. The
  default exports an unsigned APK for offline signing. The workflow never
  publishes a release. Debug fixtures stay on disposable test runners.
- Keep the original signing key and an independent secure backup. For Actions
  signing, configure `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEY_ALIAS`,
  `ANDROID_STORE_PASSWORD` and `ANDROID_KEY_PASSWORD`. Never substitute a
  new key. Actions verifies the signed build against the public build 10
  certificate. After offline signing, run `bash android/verify-release-signer.sh StudyFlow-Android.apk`
  with Android Build Tools on PATH before distributing the APK. Increase the standard app's versionCode for each new release.
- Before publishing, compare the signer against the previous standard APK.
  On a disposable Android device, populate the old version offline, install the
  signed update in place without clearing data, force-stop and reopen twice.
  Check the workspace and pairing using [the native checklist](../tests/lan/VERIFY.md).
- Keep the asset named `StudyFlow-Android.apk` under `android-v{versionCode}`.
  Mark the GitHub release as a prerelease so Windows remains the latest desktop
  download. The direct updater checks the 40 most recent releases. Keep old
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
