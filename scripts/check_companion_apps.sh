#!/usr/bin/env bash
# Does the source of Home Assistant's phone apps still save an export under the name the card gives it?
# Nothing here can run the apps, and a changed one fails without an error. A failure means: read that
# app's download code again, then correct the card or this check.
source "$(dirname "$0")/common.sh"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
failed=0

fetch() { # <repository> <folder>
  git clone -q --depth 1 --filter=blob:none --sparse "https://github.com/home-assistant/$1" "$work/$1"
  git -C "$work/$1" sparse-checkout set "$2"
}

expect() { # <what it means> <repository> <file pattern> <regular expression, across lines>
  if grep -rqPz --include="$3" "$4" "$work/$2"; then
    ok "$1"
  else
    err "$1: not found in home-assistant/$2"
    failed=1
  fi
}

fetch android app/src/main
expect 'Android: the bridge is externalAppV2' android '*.kt' 'EXTERNAL_APP_V2\w* = "externalAppV2"'
expect 'Android: handleBlob takes the data and a file name' android '*.kt' \
  '@SerialName\("handleBlob"\)\s+data class \w+\([^)]*\bval data: String,\s*val filename: String'
expect 'Android: the file is saved under that name' android '*.kt' \
  'saveDataUri\(\s*url = data,\s*mimetype = "",\s*filename = filename'

fetch ios Sources/App/Frontend
expect 'iOS: a download is saved under the name the link suggests' ios '*.swift' \
  'suggestedFilename: String\s*\) async -> URL\? \{[^}]*let name = suggestedFilename'

exit "$failed"
