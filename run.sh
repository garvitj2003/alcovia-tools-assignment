#!/usr/bin/env bash
# Start the Alcovia tool layer. Installs dependencies on the first run.
set -euo pipefail
cd "$(dirname "$0")"
if [ ! -d node_modules ]; then
  npm install --silent
fi
exec npm start --silent
