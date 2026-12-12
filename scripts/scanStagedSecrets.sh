#!/bin/sh
# Stops a commit when a staged change holds a key, a token or a database address with a password.
# The settings are in .betterleaks.toml.

if ! command -v betterleaks > /dev/null; then
  echo "The secret scan needs betterleaks, and it is not installed."
  echo "Install it with: brew install betterleaks"
  exit 1
fi

if betterleaks git --pre-commit --staged --config .betterleaks.toml --redact --no-banner --verbose --log-level warn; then
  exit 0
fi

echo "The commit is stopped. Take the secret out of the staged change."
echo "If it is a made-up value, end its line with a comment that says: betterleaks:allow"
exit 1
