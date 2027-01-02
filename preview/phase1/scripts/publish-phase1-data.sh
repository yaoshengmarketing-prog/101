#!/usr/bin/env bash
set -euo pipefail

data_dir=preview/phase1/data
status_file=$data_dir/status.json
case "${COMMIT_PLAN:?}" in
  full)
    git add -- "$data_dir"
    htmls=()
    for html in preview/phase1/basketball-v2-hub.html preview/phase1/basketball-v2-preview.html \
      preview/phase1/football-v2-hub.html preview/phase1/football-v2-preview.html \
      preview/phase1/hockey-v2-hub.html preview/phase1/hockey-v2-preview.html \
      preview/phase1/tennis-v2-hub.html preview/phase1/tennis-v2-preview.html \
      preview/phase1/nfl-v2.html preview/phase1/nfl-v2-preview.html \
      preview/phase1/index-v2.html preview/phase1/analysis-v2.html \
      preview/phase1/methodology-v2.html preview/phase1/nba-v2.html \
      preview/phase1/epl-v2.html preview/phase1/laliga-v2.html \
      preview/phase1/seriea-v2.html preview/phase1/bundesliga-v2.html \
      preview/phase1/ligue1-v2.html preview/phase1/ucl-v2.html \
      preview/phase1/nhl-v2.html preview/phase1/atp-v2.html \
      preview/phase1/wta-v2.html preview/phase1/nba-standings-v2.html \
      preview/phase1/epl-standings-v2.html preview/phase1/bundesliga-standings-v2.html \
      preview/phase1/nhl-standings-v2.html preview/phase1/tennis-rankings-v2.html \
      preview/phase1/live-scores.html preview/phase1/basketball-live-scores.html \
      preview/phase1/football-live-scores.html preview/phase1/hockey-live-scores.html \
      preview/phase1/tennis-live-scores.html preview/phase1/nba-live-scores.html \
      preview/phase1/epl-live-scores.html preview/phase1/laliga-live-scores.html \
      preview/phase1/seriea-live-scores.html preview/phase1/bundesliga-live-scores.html \
      preview/phase1/ligue1-live-scores.html preview/phase1/ucl-live-scores.html \
      preview/phase1/nhl-live-scores.html; do
      if [ -f "$html" ]; then htmls+=("$html"); fi
    done
    if [ "${#htmls[@]}" -gt 0 ]; then git add -- "${htmls[@]}"; fi
    ;;
  heartbeat) git add -- "$status_file" ;;
  *) exit 1 ;;
esac
if git diff --cached --quiet; then
  exit 0
fi

retry_count=${RETRY_COUNT:-0}
case "$retry_count" in
  0|1|2) ;;
  *) echo '::error::資料重跑次數無效'; exit 1 ;;
esac

retry_workflow() {
  if [ "$retry_count" -ge 2 ]; then
    echo '::error::最新 main 一直變動，資料重跑已達上限'
    return 1
  fi
  echo '::notice::改由新的工作流在最新 main 重跑資料產生與驗證'
  gh workflow run preview-phase1-data.yml --ref main \
    -f "retry_count=$((retry_count + 1))" \
    -f "retry_scheduled=${RETRY_SCHEDULED:-false}" \
    -f "integrity=${INTEGRITY_FORCE:-false}" \
    -f "corners_backfill=${CORNERS_BACKFILL:-false}"
}

git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
git commit -m "Update Phase 1 preview data"

for attempt in 1 2 3 4; do
  if git push origin HEAD:main; then
    gh workflow run site-pages.yml --ref main
    exit 0
  fi

  git fetch origin main
  upstream=$(git rev-parse FETCH_HEAD)
  if git merge-base --is-ancestor HEAD "$upstream"; then
    exit 0
  fi
  base=$(git rev-parse HEAD^)
  if [ "$upstream" = "$base" ]; then
    sleep "$attempt"
    continue
  fi

  # Even a clean rebase could publish data built by an older generator.
  if [ "$COMMIT_PLAN" = full ] && ! git diff --quiet "$base" "$upstream" -- . ":(exclude)$data_dir" ":(exclude)football/official-odds-snapshots.json"; then
    retry_workflow
    exit 0
  fi

  if ! git rebase --autostash "$upstream"; then
    conflicts=$(git diff --name-only --diff-filter=U)
    if [ "$conflicts" = "$status_file" ]; then
      # REBASE_HEAD contains this run's status; the rebased parent is current main.
      git restore --source=REBASE_HEAD --staged --worktree -- "$status_file"
      if git diff --cached --quiet; then
        git rebase --skip
      else
        GIT_EDITOR=true git rebase --continue
      fi
    elif [ -n "$conflicts" ]; then
      git rebase --abort
      retry_workflow
      exit 0
    else
      exit 1
    fi
  fi
  if [ "$(git rev-parse HEAD)" = "$upstream" ]; then
    exit 0
  fi
done
exit 1
