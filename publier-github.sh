#!/bin/sh
# Publie l'outil sur GitHub (dépôt public pYassine/domifa-rgaa-dsfr, compte personnel) et met le site GitHub Pages à jour.
#   main      les sources : un instantané de HEAD, posé sur le commit GitHub précédent
#   gh-pages  le site construit (node build.mjs) : c'est cette branche que GitHub Pages sert
# Le site est construit ici, pas par GitHub Actions.
# Les commits sont signés avec l'adresse noreply GitHub : ni l'historique ni les emails du dépôt GitLab ne sortent.
# Prérequis : remote « github », gh connecté, tout commité en local (seul HEAD est publié).
#   --grist   relit Grist avant de construire le site (GRIST_DOC_ID et GRIST_API_KEY dans .env)
set -e
cd "$(dirname "$0")"
git fetch -q github
mail=$(gh api user --jq '"\(.id)+\(.login)@users.noreply.github.com"')
nom=$(gh api user --jq '.login')
signer() { GIT_AUTHOR_NAME="$nom" GIT_AUTHOR_EMAIL="$mail" GIT_COMMITTER_NAME="$nom" GIT_COMMITTER_EMAIL="$mail" git commit-tree "$@"; }
titre=$(git log -1 --format=%s)

# 1. les sources
tree=$(git rev-parse 'HEAD^{tree}')
if git rev-parse -q --verify 'github/main^{tree}' > /dev/null && [ "$tree" = "$(git rev-parse 'github/main^{tree}')" ]; then
  echo "Sources : GitHub est à jour."
else
  parent=$(git rev-parse -q --verify github/main > /dev/null && echo "-p github/main" || true)
  git push -q github "$(signer "$tree" $parent -m "Publication : $titre"):refs/heads/main"
  echo "Sources publiées sur main."
fi

# 2. le site, construit à partir de HEAD dans un dossier temporaire
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git archive HEAD | tar -x -C "$tmp"
[ "$1" = "--grist" ] && [ -f .env ] && cp .env "$tmp/.env"
(cd "$tmp" && node build.mjs --out site $([ "$1" = "--grist" ] && echo --grist) > /dev/null)
touch "$tmp/site/.nojekyll"
site=$(GIT_INDEX_FILE="$tmp/index" git --work-tree="$tmp/site" add -A -f . && GIT_INDEX_FILE="$tmp/index" git write-tree)
if git rev-parse -q --verify 'github/gh-pages^{tree}' > /dev/null && [ "$site" = "$(git rev-parse 'github/gh-pages^{tree}')" ]; then
  echo "Site : GitHub Pages est à jour."
else
  parent=$(git rev-parse -q --verify github/gh-pages > /dev/null && echo "-p github/gh-pages" || true)
  git push -q github "$(signer "$site" $parent -m "Site : $titre"):refs/heads/gh-pages"
  echo "Site publié : https://$(echo "$nom" | tr '[:upper:]' '[:lower:]').github.io/domifa-rgaa-dsfr/ (en ligne sous une à deux minutes)."
fi
