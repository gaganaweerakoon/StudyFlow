#!/usr/bin/env bash
# Fail before building if protected signing inputs are absent or incompatible.
# Never print passwords or export private key material.
set -euo pipefail
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
expected=$(<"$root/release-signer.sha256")
[[ "$expected" =~ ^[a-f0-9]{64}$ ]] || { echo "Invalid pinned certificate" >&2; exit 1; }
for name in KEYSTORE STORE_PASSWORD KEY_PASSWORD KEY_ALIAS; do
  if [[ -z "${!name:-}" ]]; then
    echo "Production Android signing secret missing: $name" >&2
    exit 1
  fi
done
umask 077
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
if ! printf '%s' "$KEYSTORE" | base64 --decode > "$tmp/signing.jks"; then
  echo "Invalid signing keystore encoding" >&2
  exit 1
fi
# Export only the public certificate in DER format; hash it, not the keystore.
if ! keytool -exportcert -keystore "$tmp/signing.jks" -alias "$KEY_ALIAS" \
  -storepass:env STORE_PASSWORD -file "$tmp/certificate.der" >/dev/null 2>&1; then
  echo "Production keystore or alias/password is invalid" >&2
  exit 1
fi
actual=$(sha256sum "$tmp/certificate.der" | cut -d' ' -f1)
if [[ "$actual" != "$expected" ]]; then
  echo "Production keystore certificate does not match the pinned signer" >&2
  exit 1
fi
# Creating a CSR requires possession of the private key and validates the
# alias and key password without exporting any private key bytes.
if ! keytool -certreq -keystore "$tmp/signing.jks" -alias "$KEY_ALIAS" \
  -storepass:env STORE_PASSWORD -keypass:env KEY_PASSWORD \
  -file "$tmp/probe.csr" >/dev/null 2>&1; then
  echo "Production private signing key cannot be used" >&2
  exit 1
fi
echo "Production Android signing identity verified."
