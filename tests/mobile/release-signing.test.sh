#!/usr/bin/env bash
# Isolated, synthetic signing identities. Never touches production secrets.
set -euo pipefail
umask 077
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
cp "$root/android/verify-release-keystore.sh" "$root/android/verify-release-signer.sh" "$tmp/"
export STORE_PASSWORD="$(openssl rand -hex 24)"
export KEY_PASSWORD="$STORE_PASSWORD"
export KEY_ALIAS=fixture
keytool -genkeypair -storetype PKCS12 -keystore "$tmp/key.p12" -alias "$KEY_ALIAS" -keyalg RSA -keysize 2048 -validity 1 -dname CN=Test -storepass:env STORE_PASSWORD -keypass:env KEY_PASSWORD >/dev/null 2>&1
keytool -exportcert -keystore "$tmp/key.p12" -alias "$KEY_ALIAS" -storepass:env STORE_PASSWORD -file "$tmp/cert.der" >/dev/null 2>&1
sha256sum "$tmp/cert.der" | cut -d' ' -f1 > "$tmp/release-signer.sha256"
export KEYSTORE="$(base64 -w0 "$tmp/key.p12")"
bash "$tmp/verify-release-keystore.sh"
expect_fail() { if "$@" >/dev/null 2>&1; then echo "FAIL: unexpected signing acceptance" >&2; exit 1; fi; }
expect_fail env KEYSTORE= bash "$tmp/verify-release-keystore.sh"
expect_fail env KEY_ALIAS=invalid bash "$tmp/verify-release-keystore.sh"
expect_fail env STORE_PASSWORD=invalid bash "$tmp/verify-release-keystore.sh"
expect_fail env KEYSTORE=not-base64 bash "$tmp/verify-release-keystore.sh"
# Different certificate but otherwise valid keystore.
keytool -genkeypair -storetype PKCS12 -keystore "$tmp/wrong.p12" -alias "$KEY_ALIAS" -keyalg RSA -keysize 2048 -validity 1 -dname CN=Wrong -storepass:env STORE_PASSWORD -keypass:env KEY_PASSWORD >/dev/null 2>&1
expect_fail env KEYSTORE="$(base64 -w0 "$tmp/wrong.p12")" bash "$tmp/verify-release-keystore.sh"
# APK certificate report parser fixture only (not a real APK signature test).
cat > "$tmp/apksigner" <<'MOCK'
#!/usr/bin/env bash
printf 'Number of signers: %s\nSigner #1 certificate SHA-256 digest: %s\n' "$SIGNERS" "$DIGEST"
MOCK
chmod 700 "$tmp/apksigner"
export APKSIGNER="$tmp/apksigner" SIGNERS=1 DIGEST="$(cat "$tmp/release-signer.sha256")"
bash "$tmp/verify-release-signer.sh" test.apk >/dev/null
expect_fail env SIGNERS=2 bash "$tmp/verify-release-signer.sh" test.apk
expect_fail env DIGEST="$(printf '%064d' 0)" bash "$tmp/verify-release-signer.sh" test.apk
printf 'PASS: key preflight and APK signer parser, seven rejection cases.\n'
