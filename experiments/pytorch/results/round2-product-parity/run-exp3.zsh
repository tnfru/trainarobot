#!/usr/bin/env zsh
set -u
set -o pipefail

worktree=${0:A:h:h:h:h:h}
result_root=${0:A:h}/exp3
mkdir -p $result_root/logs $result_root/status
print -r -- $$ > $result_root/orchestrator.pid
print -r -- "started $(date -Is)" > $result_root/orchestrator.status

run_one() {
  local name=$1
  local rollout=$2
  local epochs=$3
  local seed=$4
  local output=$result_root/${name}-seed-${seed}.json
  local log=$result_root/logs/${name}-seed-${seed}.log
  local state=$result_root/status/${name}-seed-${seed}.status

  if [[ -s $output ]] && jq -e --argjson rollout $rollout --argjson epochs $epochs '.samples == 524288 and .environment_features.lidar_frame_count == 1 and .config.rollout_samples == $rollout and .config.epochs == $epochs and .config.target_kl == 0.01 and .config.max_gradient_norm == 0.7 and .environments == 4' $output >/dev/null 2>&1; then
    print -r -- "complete cached $(date -Is)" > $state
    return 0
  fi

  print -r -- "running started=$(date -Is)" > $state
  (
    cd $worktree/experiments/pytorch
    uv run --locked tar-pytorch train \
      --level 4 --arena standard --device cpu --seed $seed \
      --samples 524288 --environments 4 --rollout-samples $rollout \
      --minibatch-size 64 --epochs $epochs --hidden-size 64 --hidden-depth 2 \
      --learning-rate 0.0003 --max-gradient-norm 0.7 --target-kl 0.01 \
      --lidar-frame-count 1 --threads 2 --eval-interval 32768 \
      --eval-episodes 48 --eval-seed 60000 --output $output
  ) > $log 2>&1
  local rc=$?
  print -r -- "exit=$rc finished=$(date -Is)" > $state
  return $rc
}

rc=0
for spec in baseline:512:4 candidate-a-rollout1024:1024:4 candidate-b-epochs2:512:2 candidate-c-rollout1024-epochs2:1024:2; do
  name=${spec%%:*}
  rest=${spec#*:}
  rollout=${rest%%:*}
  epochs=${rest##*:}
  for seed in 17 29 47; do
    run_one $name $rollout $epochs $seed || {
      rc=1
      print -r -- "failed config=$name seed=$seed $(date -Is)" > $result_root/orchestrator.status
      exit $rc
    }
  done
done

print -r -- "complete $(date -Is)" > $result_root/orchestrator.status
exit $rc
