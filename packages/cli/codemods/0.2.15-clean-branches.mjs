/**
 * 0.2.15: the workflow that deletes the claude/* branches already merged into main (P26-22, the owner's
 * order; SB·6). \`sb new\` writes it since 0.2.15 (templates/app/.github/workflows); this adds it to an
 * existing app. A file already there with another text is left alone and said: the app owns it then.
 */
export const description = '.github/workflows/clean-merged-branches.yml: delete claude/* branches already merged into main';

export const PATH = '.github/workflows/clean-merged-branches.yml';

/** The same text as templates/app/.github/workflows/clean-merged-branches.yml (a test keeps them equal). */
export const WORKFLOW = `# Deletes the claude/* branches already merged into main (P26-22, the owner's order): the work sessions
# cannot delete branches, and each leftover branch keeps a preview busy. It deletes a branch only when it
# is claude/*, has no commit that main lacks (compare: ahead_by 0) and its last commit is over a day old
# (a session may have just pushed it). It never touches main nor any other branch. Only GITHUB_TOKEN, no
# third-party actions. Written by the SoloBrand framework (sb new; sb upgrade adds it, 0.2.15).
name: Clean merged branches

on:
  push:
    branches: [main]
  schedule:
    - cron: '23 7 * * *'
  workflow_dispatch:

permissions:
  contents: write

concurrency:
  group: clean-merged-branches
  cancel-in-progress: false

jobs:
  clean:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - name: Delete merged claude/* branches
        env:
          GH_TOKEN: \${{ github.token }}
          REPO: \${{ github.repository }}
        run: |
          set -euo pipefail
          now=$(date -u +%s)
          page=1
          while :; do
            names=$(gh api "repos/$REPO/branches?per_page=100&page=$page" --jq '.[].name')
            [ -z "$names" ] && break
            for name in $names; do
              # Only claude/<plain name>: letters, digits, . _ - and /. main and the rest are never touched.
              if ! printf '%s' "$name" | grep -Eq '^claude/[A-Za-z0-9._/-]+$'; then continue; fi
              ahead=$(gh api "repos/$REPO/compare/main...$name" --jq '.ahead_by') || { echo "keep (no compare): $name"; continue; }
              if [ "$ahead" != "0" ]; then echo "keep (not merged, $ahead ahead): $name"; continue; fi
              date=$(gh api "repos/$REPO/branches/$name" --jq '.commit.commit.committer.date')
              age=$(( now - $(date -u -d "$date" +%s) ))
              if [ "$age" -lt 86400 ]; then echo "keep (last commit under a day old): $name"; continue; fi
              echo "delete (merged): $name"
              gh api -X DELETE "repos/$REPO/git/refs/heads/$name"
            done
            page=$((page + 1))
          done
`;

export default async function (api) {
  let existing = null;
  try {
    existing = await api.read(PATH);
  } catch {
    existing = null;
  }
  if (existing !== null) {
    api.log(existing.replace(/\r\n/g, '\n') === WORKFLOW ? `${PATH}: already there` : `${PATH}: there with another text, left as the app has it`);
    return;
  }
  await api.write(PATH, WORKFLOW);
  api.log(`${PATH}: added (deletes claude/* branches merged into main, over a day old)`);
}
