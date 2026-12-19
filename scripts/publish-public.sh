#!/bin/sh
# Publish a filtered snapshot of HEAD to the one public repository, github.com/vishavmehra/Veil (D-248).
# The snapshot leaves out docs/, CLAUDE.md, CHECKLIST.md and every Markdown file except the root README.md,
# and stops if it finds a token or a private site id. It is pushed as an ordinary commit from a temporary
# clone; this repository's own history is never pushed (the pre-push hook refuses it).
# Usage, from the repository root with everything committed: sh scripts/publish-public.sh
set -eu
pub=https://github.com/vishavmehra/Veil.git
sha=$(git rev-parse --short HEAD)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

mkdir "$work/tree"
git archive HEAD | tar -x -C "$work/tree"
rm -rf "$work/tree/docs" "$work/tree/CLAUDE.md" "$work/tree/CHECKLIST.md"
find "$work/tree" -name '*.md' ! -path "$work/tree/README.md" -delete

# check-guards and this file hold the detection patterns themselves, so they are not scanned.
if grep -rIlE --exclude=check-guards --exclude=publish-public.sh 'ATATT[A-Za-z0-9_=-]{10,}|sk-ant-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{20}|AKIA[0-9A-Z]{16}|PRIVATE KEY-----|fc02f1ea-d92d|476663b5-7bc9' "$work/tree"; then
  echo "publish-public: the files above look like they hold a secret or a private id; nothing was pushed." >&2
  exit 1
fi

git clone -q "$pub" "$work/repo"
git -C "$work/repo" rm -rq --ignore-unmatch .
cp -a "$work/tree/." "$work/repo/"
git -C "$work/repo" add -A
if git -C "$work/repo" diff --cached --quiet; then
  echo "publish-public: the public repository already matches $sha."
  exit 0
fi
git -C "$work/repo" -c user.name="$(git config user.name)" -c user.email="$(git config user.email)" \
  commit -q -m "Veil: source, README and assets for Codegeist 2026 (snapshot of the private branch at $sha)"
git -C "$work/repo" push -q origin HEAD
echo "publish-public: pushed $(git -C "$work/repo" rev-parse --short HEAD) (snapshot of $sha)."
