#!/usr/bin/env bash
# Run from a terminal with GitHub access. Clone the target first so its existing
# history and any unrelated files are preserved. No force push is used.
set -euo pipefail
root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
remote="${1:-git@github.com:TrSonHien/Ricochet-Lab.git}"
checkout="$(mktemp -d -t ricochet-github-XXXXXX)"
printf 'Publishing checkout: %s\n' "$checkout"
git clone -- "$remote" "$checkout"
cd "$checkout"
if ! git rev-parse --verify HEAD >/dev/null 2>&1; then
  git symbolic-ref HEAD refs/heads/main
fi
files=(.gitignore README.md MATCH.md HERMES.md TODO.md publish-github.sh arena.mjs arena.test.mjs maps.mjs render.mjs spectator.css ui.mjs index.html server.mjs server.test.mjs bot-example.mjs match.mjs bots/codex.mjs bots/agy.mjs)
for file in "${files[@]}"; do
  mkdir -p "$(dirname -- "$file")"
  cp -- "$root/$file" "$file"
done
git add -- "${files[@]}"
if ! git diff --cached --quiet; then
  git commit -m "Publish Ricochet Lab and three-agent challenge"
fi
git push -u origin HEAD
printf 'Published %s\n' "$(git rev-parse HEAD)"
