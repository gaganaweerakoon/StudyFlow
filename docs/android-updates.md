# Android update distribution

## Direct channel

The release variant uses the separate application ID `io.github.gaganaweerakoon.studyflow.direct`. Install once, export a JSON backup from the preview and review the import in the new app. Keep the old app installed until the data has been verified. The two applications have independent private storage.

Use the Android sealed preview workflow with the direct input enabled. A repository owner provisions ANDROID_KEYSTORE_BASE64, ANDROID_KEY_ALIAS, ANDROID_STORE_PASSWORD and ANDROID_KEY_PASSWORD in Actions secrets. Retain an independent private backup. Never substitute an ephemeral key. Increment versionCode for each subsequent release. Publish the verified StudyFlow-Android.apk as a GitHub prerelease tagged android-v followed by its numeric versionCode, keeping the Windows release latest. The feed checks the 40 most recent releases. Downloads use the fixed repository and validate the GitHub asset digest, package, version and installed signer. Android requires user consent to install. Optional checks occur on launch or reconnect.

## Legacy Play channel


Regular installations have no feed by default. The Android workflows build preview artifacts only. A branch or a CI artifact is insufficient. No background polling is enabled.

1. Register each supported package with Google Play, including a distinct preview listing if preview updates are needed. Use compatible signing keys for successive installs. Ephemeral CI debug signatures cannot upgrade via Play. Leave those builds unconfigured. Publish a compatible bundle to the intended track and wait for availability before updating its metadata.
2. Set the Gradle property `studyflowPreviewOrigin` or `studyflowProductionOrigin` at build time to a trusted lowercase HTTPS origin dedicated to Android, with no trailing slash, path or port. Host the corresponding static file at `/android/preview.json` or `/android/production.json`. Permit credential-free GET from https://appassets.androidplatform.net via CORS, without redirects. Keep metadata small (under 32 KiB).
3. Supply the exact installed application ID, channel and Play listing. Use the release's actual increasing integer version code, minimum supported API, version name and plain-text changes. Example format for production (illustrative, no live listing implied)

```json
{
  "platform": "android", "channel": "production",
  "packageName": "io.github.gaganaweerakoon.studyflow",
  "versionCode": 6, "versionName": "2.0.0", "minSdk": 26,
  "notes": "Release notes here",
  "store": "https://play.google.com/store/apps/details?id=io.github.gaganaweerakoon.studyflow"
}
```

Preview uses the .mobilepreview4 suffix in both package and listing. Check manually in Settings → Updates & About. The only handoff is to the installed Play Store for the app's own package. Play handles final device eligibility, signature checks and user consent. No sideload, alternate URL or desktop fallback is supported.

For manual releases, keep the Android download QR in both Windows public directories and the Mobile Companion release link pinned to the immutable android-v{versionCode} release asset. Never delete or rename that APK during a future Windows release. Decode both SVGs at display size and compare the public download SHA-256 against the signed APK before publishing Windows. The pairing QR is separate and temporary.
