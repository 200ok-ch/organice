#!/usr/bin/env bash
#
# Runs a command that installs Ubuntu packages, as root, in CI:
#
#   ./bin/ci_install.sh sh -c 'apt-get update -yq && apt-get install -yq pandoc'
#
# The package mirror of the GitHub runners is sometimes so slow that an
# install of 30 seconds takes more than 20 minutes. apt does not give up,
# as it still receives data. So this stops the command after
# INSTALL_TIMEOUT and tries again without that mirror. apt keeps the
# packages that it has already downloaded.

set -uo pipefail

limit="${INSTALL_TIMEOUT:-3m}"
attempts=3
# The mirrors that apt uses on GitHub runners, one per line
mirrors=/etc/apt/apt-mirrors.txt

for attempt in $(seq "$attempts"); do
  # `timeout` runs as root, too: it could not stop apt otherwise.
  sudo env "PATH=$PATH" timeout --kill-after=10s "$limit" "$@" && exit 0
  status=$?
  echo "::warning::Attempt $attempt of $attempts to install packages failed with status $status (124: stopped after $limit)"

  if [ -f "$mirrors" ] && grep -v azure "$mirrors" | grep -q '^http'; then
    sudo sed -i '/azure/d' "$mirrors"
  fi
  # Finish what was interrupted, otherwise apt refuses to run
  sudo dpkg --configure -a
done

exit "$status"
