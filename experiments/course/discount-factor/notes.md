**Part 1 (Open mat, 40k) re-measured.** The planner probe (last 250 episodes) gave γ 0.8 = 70, 50, 81, 81, 80 % and γ 0.99 = 25, 0, 47, 49, 54 %. With the lesson metric (last 100 tries) and the browser's exact run, γ 0.8 reaches 70 to 100 % and γ 0.99 0 to 70 % (tables above). Same direction on every seed, wider gap. The vision copy ("Short-sighted wins here") stays. Run A mostly fails at the time limit, not at a wall (30 to 93 % time-outs in its last 100 tries against 0 to 29 % for γ 0.8). Its goal is still far off when it has to start moving. The on-screen reason stays at what is certainly true; the confound (the product shaping does not contain γ, vision §3) is for the doc only.

**Part 2, first attempt (#32): the Dead end cups failed their gate.** Gate: γ 0.99 beats γ 0.8 by at least 30 points on at least 4 of 5 seeds within 60,000 steps. At most three maps. `scripts/dead-end-probe.ts <map> <seed> [samples]` reproduces every row: fixed start and goal on the 6 x 3 m floor, the custom-level time limit, PPO product defaults, JS CPU, training success over the last 100 tries.

| Map | Shape | Budget | γ 0.8 (1337, 17, 29, 47, 101) | γ 0.99 (1337, 17, 29, 47, 101) |
| --- | --- | ---: | --- | --- |
| 1 `1-cup` | U 1.6 m tall, 1 m deep, gaps of 0.7 m; start 1.5 m, goal 1.6 m from it | 60k | 0, 0, 0, 0, 0 % | 0, 0, 0, 0, 0 % |
| 2 `2-small-cup` | U 1 m tall, 0.5 m deep; start 1.7 m, goal 0.9 m from it | 60k | 0, 0, 0, 0, 0 % | 0, 0, 1, 0, 0 % |
| control `control-empty` | map 2's start and goal, no wall | 60k | 100, 89, 100, 100, 100 % | not measured |
| 3 `3-shallow-cup` | U 0.8 m tall, 0.35 m deep; start 1.35 m, goal 0.7 m from it | 60k | 0, 0, 0, 0, 0 % | 0, 0, 0, 0, 5 % |
| 3 `3-shallow-cup` | same | 200k | 0, 0, 0, 0, 0 % | 96, 0, 0, 0, 0 % |
| 3 `3-shallow-cup` | same | 500k | 0, 0, 0, 0, 0 % | 69, 0, 0, 0, 0 % |

Apart from the two long seed-1337 runs at γ 0.99, 92 to 100 % of the last tries end at a wall on every map: both robots learn to drive straight at the goal and into the cup. The control shows that the floor, the fixed start and the time limit are not the problem. The wall is. Within 60k neither γ separates, so the gate fails after three maps.

**Why the spec's fallback is not used either.** The issue's fallback is two labelled pre-trained robots instead of live runs. Those robots would have to show that γ 0.99 gets around the wall and γ 0.8 does not. At 200k and at 500k that holds on seed 1337 only, 1 of 5 seeds. Every on-screen claim must hold on the lesson seed and on at least 4 of 5 seeds, so showing the seed-1337 pair would be a cherry-picked claim. Part 2 left the lesson then. The check question that pointed at it ("When the way to the goal first leads away from it") was replaced by one that part 1 measures, and #45 took up the new part 2.

**Part 2, second attempt (#45): a detour floor, passed.** Lever (b) of #45: a floor where the way round is easier to find, with part 1's reward preset, reward values, settings and 40k budget unchanged, so only γ differs between the two runs. Gate: on seed 1337 and on at least 4 of 5 seeds, γ 0.99 reaches the goal in at least 50 % of its last 100 tries and γ 0.8 in at most 10 %. At most 12 candidate maps (4 to 11 below, 8 used). Same probe and protocol as above, at 40k.

| Map | Shape | γ 0.8 (1337, 17, 29, 47, 101) | γ 0.99 (1337, 17, 29, 47, 101) | Seeds passing |
| --- | --- | --- | --- | ---: |
| control `control-empty` | map 2's floor, no wall | 100 % on 1337 | 100 % on 1337 | - |
| 4 `4-flat-wall` | flat wall 1.2 m tall, 0.23 m in front of the goal, start 2.2 m before it | 0, 0, 0, 0, 0 % | 0, 0, 0, 1, 0 % | 0 |
| 5 `5-wall-near-start` | flat wall 1.1 m tall, 0.6 m in front of the start, goal 2.3 m behind it | 0, 0, 0, 0, 0 % | 26, 0, 0, 0, 0 % | 0 |
| 6 `6-narrow-wall` | wall 0.6 m tall halfway, start 1.3 m before it, goal 1.9 m behind it | 3, 0, 0, 0, 2 % | 31, 22, 20, 18, 34 % | 0 |
| 7 `7-narrow-short` | wall 0.5 m tall, start 1 m before it, goal 1.4 m behind it | 2, 4, 0, 4, 8 % | 33, 36, 52, 44, 49 % | 1 |
| 8 `8-narrow-shorter` | map 7's wall, start 0.75 m before it, goal 1.1 m behind it | 1, 1, 0, 0, 27 % | 34, 77, 63, 7, 60 % | 2 |
| 9 `9-offset-wall` | map 7, wall moved up: its lower end 0.12 m below the line | 1, 25, 1, 0, 0 % | 77, 75, 43, 55, 72 % | 3 |
| 10 `10-offset-lower` | map 9 with the lower end 0.15 m below the line | 0, 5, 6, 0, 9 % | 40, 31, 60, 66, 44 % | 2 |
| 11 `11-offset-closer-goal` | map 9 with the goal 0.3 m closer (1.08 m behind the wall) | 0, 0, 0, 0, 0 % | **51, 59, 64, 75, 70 %** | **5** |

What moved the numbers. A crash costs the crash penalty (12 points) and the progress the robot never makes (90 points per metre), while every route that reaches the goal collects the same progress. On map 4 the wall stood 0.35 m before the goal, so a crash forgoes only about 30 points against a goal; both γ settled for it (89 to 97 % crashes). On map 5 the wall stood so close to the start that 0.5 m of progress before it already outweighs the crash penalty, and almost every try ended there within about 40 steps. From map 6 on the wall is short and halfway: the start heading is drawn within 0.9 rad of the goal, a heading held straight passes the wall in many tries, and turning towards the goal ends in it. The likely reading, not measured per try: γ 0.8 counts about 5 steps (9 cm) ahead, so only the progress of the next steps steers it, and the goal behind the wall is out of its view. An offset wall (map 9) gives one clear short way round, and a goal closer behind it (map 11) gives more tries in the same budget. Map 11 is the lesson's floor, `lib/course/detour-floor.ts`; the tables above come from the course benchmark on it.

Geometry of the claim. The way round does not lead away from the goal on this floor: the shortest way past the wall's lower end still gets closer on every step, only more slowly than the blocked straight line. The copy says exactly that ("the way round gets closer more slowly at first"), not the old "must first drive away from it".

**Trainability on a mid-range phone.** Measured with `COURSE_SLOW_DEVICE=1 systemd-run --user --scope -p CPUQuota=25% node scripts/course-discount-factor-smoke.mjs`: the phone viewport with all of Chromium (page and trainer worker) held to a quarter of one core of a shared virtual machine, at load average 9 to 12. Chromium's own CPU throttling (`Emulation.setCPUThrottlingRate`) is no evidence here, because it slows the page thread only: a 4x-throttled pass took the same 20 s and 15 s as an unthrottled one, since the trainer runs in a web worker. Under the quota, run A took 169 s and run B 179 s, with the same 43 % and 98 % as on desktop (the runs are deterministic). The speed guard trips at that speed. Lesson 5's 40k runs have no bundled fallback (vision §5 gives one to the 60k lessons only), so a phone this slow trains, but each run takes about three minutes. A quarter of a contended VM core is probably slower than a real mid-range phone, so treat this as a pessimistic bound. Vision §5 still asks for a spot check on a real phone before deploy.
