**Option B ships (#49).** Lesson 6 now trains with `normalizeRewardMagnitude: true` on seed 42. A flat map cannot show what the robot expects, however honest the copy. The sections below the seed search are the history of option A (#33) and stay as measured.

**Seed search.** `scripts/value-map-probe.ts --settings='{"normalizeRewardMagnitude":true}' --seeds=…`. A seed qualifies when the map takes shape (value at ~5 m above value at ~1 m, darkest cell within 0.5 m of the goal) and the run's success (last 100 tries) is at least 50 %. 17, 29, 47 and 101 qualify by the table further down, but they are the benchmark's other seeds (`course-benchmark.ts` runs the lesson seed plus those four), so the lesson seed has to be a new one.

| Seed | Success | Map | ~5 m vs ~1 m | r (value, goal distance) | Brightest / darkest from the goal | Qualifies |
| ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 1337 | 34 % | 0.9 to 3.1 | 2.6 vs 1.9 | 0.54 | 3.0 m / 0.4 m | no (success) |
| 7 | 66 % | 1.3 to 2.9 | 2.8 vs 1.8 | 0.88 | 4.4 m / 0.2 m | yes |
| 13 | 84 % | 0.8 to 3.7 | 3.4 vs 1.9 | 0.90 | 5.4 m / 0.2 m | yes |
| **42** | **79 %** | **0.7 to 3.8** | **3.5 vs 2.0** | **0.91** | **5.4 m / 0.2 m** | **yes, picked** |
| 2024 | 74 % | 0.8 to 3.0 | 2.8 vs 1.4 | 0.90 | 4.4 m / 0.4 m | yes |
| 3 | 82 % | 1.0 to 4.1 | 3.7 vs 2.2 | 0.90 | 5.4 m / 0.2 m | yes |
| 11 | 81 % | 0.9 to 3.4 | 3.1 vs 2.0 | 0.86 | 5.4 m / 0.2 m | yes |
| 23 | 77 % | 0.6 to 3.8 | 3.3 vs 1.9 | 0.85 | 5.4 m / 0.2 m | yes |
| 31 | 69 % | 0.7 to 3.8 | 3.4 vs 2.1 | 0.83 | 5.4 m / 4.2 m | no (darkest far) |
| 61 | 76 % | 0.8 to 3.5 | 3.1 vs 1.9 | 0.74 | 5.2 m / 0.4 m | yes |
| 73 | 44 % | 0.9 to 3.2 | 2.9 vs 1.7 | 0.77 | 4.7 m / 1.4 m | no |
| 89 | 77 % | 0.6 to 3.7 | 3.4 vs 1.9 | 0.87 | 5.4 m / 0.2 m | yes |
| 97 | 54 % | 0.6 to 2.5 | 2.3 vs 1.1 | 0.93 | 5.1 m / 0.4 m | yes |
| 5 | 71 % | 0.1 to 3.3 | 2.9 vs 1.7 | 0.78 | 5.4 m / 4.2 m | no (darkest far) |
| 19 | 68 % | 0.9 to 2.5 | 2.4 vs 1.5 | 0.85 | 4.1 m / 0.4 m | yes |

Seed 42 has the clearest map of the qualifying seeds: the highest correlation of value and goal distance (0.91) among those with the largest gap between 5 m and 1 m (1.5), brightest at the far wall. Seed 3 is as clear but its maximum (4.1) would clip at the scale's top. Next to blocks the map is not darker than the open floor on any seed (2.5 vs 2.7 on seed 42), so no screen claims it.

**Units and scale.** With normalisation the critic predicts scaled return, not points: the goal screen says so, the map, readout and verdict show one decimal and no unit. The colour scale is fixed at 0 to 4 (`VALUE_SCALE`), above every benchmark seed's maximum (3.6 to 3.8), for the reason below: a scale stretched to each map would paint noise as structure while the critic is fresh.

**Claims (benchmark, README).** The trained map is brightest farther from the goal than its darkest cell, and the darkest cell is within 0.5 m of the goal: 5 of 5 seeds. Before (#33, PPO defaults): 0 of 5 on both shape measures. Lesson 8's recall asked about the flat map; it asks about the bright far spot again.

**Browser (#49).** `scripts/course-value-map-smoke.mjs` on seed 42, desktop and phone: 79 % success and a map of 0.7 to 3.8, as in Node. The heatmap's maximum differs from Node's by 0.003 (3.7950 vs 3.7982): Chromium's and Node's `Math.tanh` and friends differ in the last bits, and on this seed the difference grows to the third decimal, under the one decimal the screens show. The smoke checks the shown numbers and the maximum to 0.05. The slowdown and phone measurements below were taken on seed 1337 under option A; the map's refresh work does not depend on the reward scale.

---

**The vision's verdict failed its gate.** Gate (#33): under "pay for progress" theory says the value rises with distance from the goal (about 150 points at 5 m, 80 at 1 m, γ 0.99) and drops next to blocks; the verdict, the drag sentence and the check ship only if that holds on seed 1337 and on 4 of 5 seeds. The value map table above says it does not. With PPO defaults (rewards not normalised) the critic at 60k barely tells spots apart: on seed 1337 a darker patch within about 1.5 m of the goal (43 against 51 points), on seeds 17, 29, 47 and 101 the whole floor within 0.3 points. The brightest cell is 1.6 to 3.3 m from the goal, never at the far wall, and cells next to blocks are not darker than open cells at the same distance. The dragged goal changes nothing of that.

**Why: the critic is saturated.** Its last tanh layer sits at ±1 for every state, so the output stays near the sum of its output weights. `scripts/value-map-probe.ts` evaluates the trained critic on 3,000 states of frozen driving (another floor seed, no noise): seed 29 gives 51.42 to 51.43 (p5 to p95), seed 47 47.96 to 47.97, seed 101 51.65 to 51.65, seed 17 49.18 to 49.87, seed 1337 50.06 to 51.00. The level climbs through the run (about 0 at the start, 10 to 15 at 10k, 26 to 30 at 30k, 48 to 52 at 60k on every seed), far below the roughly 300 points the last 100 tries earned (reward table above). So the map shows the critic chasing the average return, not a map of the floor.

**What ships instead** (5 of 5 seeds, claims table above): the fresh critic expects about 0 points from every spot, the trained one more from every spot (every free cell above the fresh critic's brightest), and it barely tells spots apart (darkest cell within 20 % of the brightest). The prediction is a choice ("rise everywhere / rise in some spots only / stay about the same") instead of a tap, since there is no reliable brightest spot to tap; tapping reads a spot's value. The drag screen and Routes describe the mechanism only. The check asks what a value counts, which the Bellman screen defines and no measurement has to back. The colour scale is fixed at 0 to 60 points for the whole run (`VALUE_SCALE_POINTS`, above every seed's 60k maximum), so the map brightens as the critic learns and a flat map stays flat; a scale stretched to each map's own range would paint 0.03 points of noise as structure.

**A lever, not taken: reward normalisation.** `scripts/value-map-probe.ts --settings='{"normalizeRewardMagnitude":true}'`, otherwise the lesson run:

| Seed | Success | Map (scaled units) | ~5 m vs ~1 m | Next to blocks vs open | Brightest / darkest from the goal |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1337 | 34 % | 0.9 to 3.1 | 2.6 vs 1.9 | 2.4 vs 2.4 | 3.0 m / 0.4 m |
| 17 | 66 % | 1.0 to 3.7 | 3.4 vs 2.0 | 2.5 vs 2.6 | 5.4 m / 0.2 m |
| 29 | 71 % | 1.2 to 3.6 | 3.4 vs 2.0 | 2.5 vs 2.7 | 5.4 m / 0.2 m |
| 47 | 86 % | 1.0 to 3.6 | 3.3 vs 2.2 | 2.6 vs 2.8 | 5.4 m / 0.2 m |
| 101 | 80 % | 1.1 to 3.8 | 3.5 vs 2.1 | 2.6 vs 2.7 | 5.4 m / 0.2 m |

The map then takes shape: value rises with distance and is darkest at the goal on 5 of 5 seeds, brightest at the far wall on 4 of 5 (3.0 m on seed 1337). The blocks still do not darken it on seed 1337. It would change the lesson's setup ("PPO defaults"), the critic would predict scaled units instead of points (the goal screen says "points"), and seed 1337, the lesson seed, trains to 34 % instead of 57 %. That trade is a design call, so Lesson 6 ships on defaults.

**Cost to the trainer.** `scripts/value-map-slowdown.ts --pairs=5` (`slowdown.json`): the lesson run on seed 1337, with the map refreshed every 2 s and without, in alternating order. Node runs the trainer and the map in one thread, so this is an upper bound for the browser, where the map is drawn on the main thread next to the trainer worker. The refresh work (the critic's export, its postMessage copy and the map) took 0.73 % of the run's time (median of 5 runs, 0.60 to 0.90 %); the trainer worker's own share (export and copy) was 0.076 %. The wall clock of the pairs is no measure on this host: at load average 20 on 8 CPUs the medians were 1,306 steps/s without and 1,690 steps/s with the refresh, the noise of other runs being larger than the effect. Both runs end in the same engine state, so the refresh changes no training number.

**Browser.** Desktop and phone viewports in headless Chromium (`scripts/course-value-map-smoke.mjs`) show the benchmark's numbers on seed 1337: 57 % success and a map of 43 to 51 points. The heatmap's maximum equals the benchmark's to 1e-10; the last bits differ because Chromium's and Node's `Math.tanh` and friends do. The runs took 100 s (desktop) and 83 s (phone) at load average 20, against 12 s for the same run in Node at a lower load.

**Trainability on a mid-range phone.** Measured as in Lesson 5, with `COURSE_SLOW_DEVICE=1 systemd-run --user --scope -p CPUQuota=25% node scripts/course-value-map-smoke.mjs`: the phone viewport with all of Chromium held to a quarter of one core, at load average about 20. The run took 350 s and ended on the same 57 % and the same 43 to 51 point map (the run is deterministic); the map kept refreshing during the run (screenshots `phone-slow-*`). The speed guard trips at that speed and offers only "Keep training". A quarter of a contended VM core is probably slower than a real mid-range phone, so this is a pessimistic bound; a real phone still needs a spot check before deploy (vision §5). Lesson 6 has no bundled fallback ("Use a robot trained for you"): vision §5 asks for one for the 60k lessons, but none of them ships one yet, and for this lesson it would also need the trained critic bundled.
