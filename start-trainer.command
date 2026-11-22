#!/bin/bash
# Mac launcher (the Mac version of start-trainer.cmd): double-click it in Finder.
# Starts the helper runner on port 5050 and opens the trainer in Chrome.
# Close this Terminal window (or press Ctrl+C) to stop the runner.
cd "$(dirname "$0")" || exit 1
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Install it from https://nodejs.org, then double-click this file again."
  read -r -p "Press Enter to close."
  exit 1
fi

open_trainer() {
  if [ -d "/Applications/Google Chrome.app" ]; then
    open -na "Google Chrome" --args --new-window --start-fullscreen "file://$PWD/three-lines-trainer.html"
  else
    open "three-lines-trainer.html"
  fi
}

if lsof -iTCP:5050 -sTCP:LISTEN >/dev/null 2>&1; then
  echo "The runner is already running. Opening the trainer."
  open_trainer
  exit 0
fi

(sleep 1.5; open_trainer) &
echo "3Lines Trainer runner. Close this window to stop it."
exec node trainer-runner.js
