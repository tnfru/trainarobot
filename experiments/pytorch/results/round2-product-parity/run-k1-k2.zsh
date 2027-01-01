#!/usr/bin/env zsh
set -u
set -o pipefail

worktree=${0:A:h:h:h:h:h}
result_root=${0:A:h}/k1-k2
mkdir -p $result_root/logs $result_root/status
print -r -- $$ > $result_root/orchestrator.pid
print -r -- "started $(date -Is)" > $result_root/orchestrator.status

run_one() {
  local frames=$1
  local level=$2
  local seed=$3
  local output=$result_root/k${frames}-level-${level}-seed-${seed}.json
  local log=$result_root/logs/k${frames}-level-${level}-seed-${seed}.log
  local state=$result_root/status/k${frames}-level-${level}-seed-${seed}.status

  if [[ -s $output ]] && jq -e --argjson frames $frames '.samples == 524288 and .environment_features.lidar_frame_count == $frames and .config.target_kl == 0.01 and .config.max_gradient_norm == 0.7 and .environments == 4' $output >/dev/null 2>&1; then
    print -r -- "complete cached $(date -Is)" > $state
    return 0
  fi

  print -r -- "running started=$(date -Is)" > $state
  (
    cd $worktree/experiments/pytorch
    uv run --locked tar-pytorch train \
      --level $level --arena standard --device cpu \
      --seed $seed --samples 524288 --environments 4 --rollout-samples 512 \
      --minibatch-size 64 --epochs 4 --hidden-size 64 --hidden-depth 2 \
      --learning-rate 0.0003 --max-gradient-norm 0.7 --target-kl 0.01 \
      --lidar-frame-count $frames --threads 2 --eval-interval 32768 \
      --eval-episodes 48 --eval-seed 60000 --output $output
  ) > $log 2>&1
  local rc=$?
  print -r -- "exit=$rc finished=$(date -Is)" > $state
  return $rc
}

typeset -a pids
for frames in 1 2; do
  for level in 2 4; do
    for seed in 17 29 47; do
      run_one $frames $level $seed &
      pids+=($!)
    done
  done
done

rc=0
for pid in $pids; do
  wait $pid || rc=1
done
print -r -- "$([[ $rc == 0 ]] && print complete || print failed) $(date -Is)" > $result_root/orchestrator.status
exit $rc
