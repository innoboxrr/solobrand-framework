#!/usr/bin/env bash
# Owner's rule: no commit names an AI assistant as author, committer, co-author (trailers) or
# session ("Generated with Claude Code"). Exits 1 and lists the offending commits; 0 when clean.
# Runs over the whole history of the repository in the current directory (CI: fetch-depth 0).
set -euo pipefail

# The only exception, by exact hash: c64916f, wrong author set by an environment hook,
# 2026-12-08; owner's exception 2026-12-09. Nothing else is exempt.
ALLOWED='^c64916fbdf2843849bf8b32e982d5de2fc61968e '

# One line per commit (full hash first, trailers unfolded onto it), so the exception drops only it.
bad="$(git log --format='%H %an <%ae> | %cn <%ce> %(trailers:only,unfold,separator=%x20)' | grep -vE "$ALLOWED" | grep -iE 'claude|anthropic' || true)"
for sha in $(git log --format='%H'); do
  [[ "$sha " =~ $ALLOWED ]] && continue
  if git log -1 --format='%B' "$sha" | grep -qiE 'generated with \[?claude|claude\.ai/code'; then
    bad="$bad"$'\n'"$sha (message)"
  fi
done
bad="$(printf '%s' "$bad" | sed '/^$/d')"
if [ -n "$bad" ]; then
  echo "::error title=Commit authorship::A commit names an AI assistant as author, co-author or session:"
  echo "$bad"
  exit 1
fi
