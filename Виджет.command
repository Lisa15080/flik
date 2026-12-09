#!/bin/zsh
cd "$(dirname "$0")"
if [[ -x .venv/bin/python ]]; then
  exec .venv/bin/python desktop_widget.py
fi
exec python3 desktop_widget.py
