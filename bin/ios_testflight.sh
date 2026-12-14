#!/usr/bin/env bash
#
# Build the iOS app and upload it to TestFlight.
#
# Needs an App Store Connect API key in the environment:
#
#   ASC_KEY_ID      key ID
#   ASC_ISSUER_ID   issuer ID
#   ASC_KEY_PATH    path to the AuthKey_<key id>.p8 file
#
# and the team in ios/App/App/Local.xcconfig. See "Building the iOS
# app" in CONTRIBUTING.org.
#
# By default Xcode manages signing, which needs a key with the Admin
# role. With IOS_PROVISIONING_PROFILE set to the name of an installed
# App Store profile, the build is signed with that profile and its
# "Apple Distribution" certificate from the keychain instead; then a
# key with the Developer role is enough (used by CI).
#
# ARCHIVE_ONLY=1 stops after an unsigned archive, as a build check; that
# needs no API key.

set -euo pipefail

cd "$(dirname "$0")/.."

archive_only="${ARCHIVE_ONLY:-}"
profile="${IOS_PROVISIONING_PROFILE:-}"
export_options=ios/App/ExportOptions.plist
archive_flags=(CODE_SIGNING_ALLOWED=NO)
export_flags=()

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
  export_flags=(
    -authenticationKeyPath "$(cd "$(dirname "$ASC_KEY_PATH")" && pwd)/$(basename "$ASC_KEY_PATH")"
    -authenticationKeyID "$ASC_KEY_ID"
    -authenticationKeyIssuerID "$ASC_ISSUER_ID"
  )
  if [ -z "$profile" ]; then
    export_flags+=(-allowProvisioningUpdates)
    archive_flags=("${export_flags[@]}")
  fi
fi

if [ ! -f ios/App/App/Local.xcconfig ]; then
  echo "error: ios/App/App/Local.xcconfig is missing (DEVELOPMENT_TEAM)" >&2
  exit 1
fi

# App Store Connect wants a new build number for every upload.
build_number="$(date -u +%Y%m%d%H%M)"
archive="ios/DerivedData/organice-$build_number.xcarchive"

if [ -z "$archive_only" ] && [ -n "$profile" ]; then
  # The archive stays unsigned; the export signs it with the profile.
  team="$(sed -n 's/^DEVELOPMENT_TEAM *= *//p' ios/App/App/Local.xcconfig)"
  bundle_id="$(sed -n 's/.*PRODUCT_BUNDLE_IDENTIFIER = \(.*\);/\1/p' ios/App/App.xcodeproj/project.pbxproj | head -1)"
  mkdir -p ios/DerivedData
  export_options=ios/DerivedData/ExportOptions.plist
  cp ios/App/ExportOptions.plist "$export_options"
  plutil -replace signingStyle -string manual "$export_options"
  plutil -replace teamID -string "$team" "$export_options"
  plutil -replace signingCertificate -string "Apple Distribution" "$export_options"
  plutil -replace provisioningProfiles -json "{\"$bundle_id\": \"$profile\"}" "$export_options"
fi

yarn ios:sync

xcodebuild archive \
  -project ios/App/App.xcodeproj \
  -scheme App \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -derivedDataPath ios/DerivedData \
  -archivePath "$archive" \
  "${archive_flags[@]}" \
  CURRENT_PROJECT_VERSION="$build_number"

if [ -n "$archive_only" ]; then
  echo "Archived build $build_number: $archive"
  exit 0
fi

xcodebuild -exportArchive \
  -archivePath "$archive" \
  -exportOptionsPlist "$export_options" \
  -exportPath "ios/DerivedData/export-$build_number" \
  "${export_flags[@]}"

echo "Uploaded build $build_number. It shows up in TestFlight once Apple has processed it."
