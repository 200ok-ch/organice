#!/usr/bin/env bash
#
# Build the iOS app and upload it to TestFlight.
#
# Needs an App Store Connect API key (role: Admin) in the environment:
#
#   ASC_KEY_ID      key ID
#   ASC_ISSUER_ID   issuer ID
#   ASC_KEY_PATH    path to the AuthKey_<key id>.p8 file
#
# and the team in ios/App/App/Local.xcconfig. See "Building the iOS
# app" in CONTRIBUTING.org.
#
# ARCHIVE_ONLY=1 stops after an unsigned archive, as a build check; that
# needs no API key.

set -euo pipefail

cd "$(dirname "$0")/.."

archive_only="${ARCHIVE_ONLY:-}"
auth=(CODE_SIGNING_ALLOWED=NO)

if [ -z "$archive_only" ]; then
  for var in ASC_KEY_ID ASC_ISSUER_ID ASC_KEY_PATH; do
    if [ -z "${!var:-}" ]; then
      echo "error: $var is not set (see the header of $0)" >&2
      exit 1
    fi
  done
  if [ ! -f "$ASC_KEY_PATH" ]; then
    echo "error: ASC_KEY_PATH does not point to a file" >&2
    exit 1
  fi
  auth=(
    -allowProvisioningUpdates
    -authenticationKeyPath "$(cd "$(dirname "$ASC_KEY_PATH")" && pwd)/$(basename "$ASC_KEY_PATH")"
    -authenticationKeyID "$ASC_KEY_ID"
    -authenticationKeyIssuerID "$ASC_ISSUER_ID"
  )
fi

if [ ! -f ios/App/App/Local.xcconfig ]; then
  echo "error: ios/App/App/Local.xcconfig is missing (DEVELOPMENT_TEAM)" >&2
  exit 1
fi

# App Store Connect wants a new build number for every upload.
build_number="$(date -u +%Y%m%d%H%M)"
archive="ios/DerivedData/organice-$build_number.xcarchive"

yarn ios:sync

xcodebuild archive \
  -project ios/App/App.xcodeproj \
  -scheme App \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -derivedDataPath ios/DerivedData \
  -archivePath "$archive" \
  "${auth[@]}" \
  CURRENT_PROJECT_VERSION="$build_number"

if [ -n "$archive_only" ]; then
  echo "Archived build $build_number: $archive"
  exit 0
fi

xcodebuild -exportArchive \
  -archivePath "$archive" \
  -exportOptionsPlist ios/App/ExportOptions.plist \
  -exportPath "ios/DerivedData/export-$build_number" \
  "${auth[@]}"

echo "Uploaded build $build_number. It shows up in TestFlight once Apple has processed it."
