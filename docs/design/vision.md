# Train a Robot: the learning path

This is the design plan the course was built from, written in October 2026 before the first
lesson existed. The ten lessons are live today. The lesson files in `lib/course/lessons/` and the
measurements in `experiments/course/` hold the current state; where they differ from this plan,
they are right. "Slice" and "S1" to "S12" name the build steps, "planner probe" the first
measurements in Appendix A.

## 1. The problem today

What a first visitor gets on trainarobot.run (fresh Chromium profile, desktop 1440x900 and phone 390x844, 18.10.2026):

- One page. The tutorial (#21) guides one change: Open mat, learning rate 0.00005, then 0.001. After that the full workspace opens: 7 levels, robot presets, sensor rigs, about 35 training settings, the level editor and the leaderboard. Nothing says what to try next. First users said the same.
- **The tutorial contradicts itself.** At 40,000 samples (about 6 s on a fast desktop) the card says "It keeps crashing into the walls. It is barely learning." Training keeps running. With the same untuned rate the success rate reached 55 % about 20 s after Start and 94 % after about 40 s, while the card still said "barely learning". The before/after contrast only exists if the visitor pauses at the right moment.
- The tutorial tells the answer ("Slide it up to 0.00100") instead of asking for a prediction.
- MEAN REWARD reads 196 while success is 2 %, because the progress reward dominates the score. Nothing explains that.
- The 7 levels are labelled "LESSON 1 · OPEN MAT" in the heading but "CHOOSE A CHALLENGE" in the panel.
- On a phone the 6 x 3 m arena is about 180 px tall. The robot is a dot.

Strengths to keep: training starts in under 2 s, runs locally, real robot profiles, real PPO and DQN, honest settings copy, a fair leaderboard, clip export of the best run.

## 2. Design principles

Ranked by strength of evidence. Sources are in the [appendix](#appendix-b-sources).

1. **Show first, explain, then ask (#61).** At most one guess before a lesson's first run, framed as "what do you think happens?" and never graded; then the run, an explain screen on what it showed, and only then verdicts and checks on what the run and the explain screen taught. A later run gets its own explain screen before the verdict or check after it (#68). Newcomers read a question on something not yet shown as a test. Students who only watched a physics demo understood it no better than students who saw none; students who predicted first did clearly better (Crouch, Fagen, Callan, Mazur 2004). Pretesting helps the tested material (g = 0.54), not related material (g = 0.04), so the prediction targets exactly the lesson's concept. Wrong guesses help when feedback follows (Kornell, Hays, Bjork 2009). No penalty for wrong guesses, and no grade on screen.
2. **One concept, one control, everything else hidden.** Coherence d = 0.86, signalling d = 0.41 (Mayer). The changed number and the changed curve are highlighted.
3. **Learner-paced screens of at most two sentences, three where a screen says a term in plain words for the first time; an explain screen has 2 to 5, formulas allowed.** Segmenting d = 0.79. The learner presses Next; nothing advances on its own except a run ending.
4. **Fixed-budget runs that stop by themselves, from scratch, same seed.** Comparisons are at equal samples (the scientific rule, and the fix for today's tutorial). Run B is drawn over run A.
5. **Feedback says why.** Feedback effect d = 0.48, larger the more information it carries (Wisniewski, Zierer, Hattie 2020).
6. **A recall of an earlier idea may close a lesson, never open it (#61).** Testing effect, g about 0.5 (Roediger and Karpicke 2006; Rowland 2014), stronger with spacing.
7. **Draw what the agent believes on the arena.** Value colours and policy routes, as in REINFORCEjs GridWorld. Trails of recent tries make exploration visible.
8. **Fade guidance, keep an expert exit.** Lesson 1 is a worked example, later lessons let the learner choose, the graduation lets him design. An "I know RL: open the lab" link is always visible (expertise reversal).
9. **Fixed seeds in concept lessons, one lesson about seeds.** Same settings, different seeds, statistically different results (Henderson et al. 2018). Report spread, not one number (Agarwal et al. 2021).
10. **A trained robot moves within 2 s, the first click starts Lesson 1, the sandbox comes last.** Mario 1-1, Portal, Nicky Case's "play, then label, then sandbox". The viral sims (BoxCar2D, MarI/O) show that watching improvement hooks people; they also show it teaches nothing on its own. The replay is the reward, not the lesson.
11. **Linear path with checkmarks. No streaks, no XP, no guilt.** Duolingo's path gave learners "a clear path to follow". Streaks work by loss aversion; without accounts they are only a guilt device.
12. **Reward design is the core RL skill.** Novices underestimate how much of ML is human decisions (Sulmont et al. 2019). Specification gaming is the flip side (Krakovna; DeepMind). One lesson lets the reward fail on purpose (productive failure, Sinha and Kapur 2021).
13. **Every on-screen claim is measured.** A claim must hold on the lesson's fixed seed in the browser and on at least 4 of 5 seeds in the lesson benchmark. If the measurement changes, the copy changes. Where the outcome can go either way, the copy branches on the learner's own numbers.

## 3. The learning path

Ten lessons, about 2 to 4 minutes each, 30 to 40 minutes in total. Each step follows the BUT/THEREFORE chain (Nicky Case): the robot learns from reward, THEREFORE how big a step; BUT it only learns what it tries; BUT what it tries to get is what you pay; THEREFORE how far ahead does it count; THEREFORE what does it expect; BUT there is more than one way to learn from experience; BUT one run can fool you; BUT does it work on a new floor; THEREFORE you are ready for the lab.

| # | Lesson (slug) | RL concept | The one control | Map, budget per run | Evidence |
| ---: | --- | --- | --- | --- | --- |
| 1 | Trial and error (`trial-and-error`) | Agent-environment loop, reward, episode | Drive it yourself, then Train | Open mat, 40k | measured |
| 2 | How big a step (`learning-rate`) | Learning rate | Learning rate | Open mat, 2 x 40k (+1 optional) | measured, run C to verify |
| 3 | Try something new (`exploration`) | Exploration (PPO action noise σ) | Exploration | Stone garden, 2 x 60k | measured, mechanism to verify |
| 4 | You get what you reward (`reward-hacking`) | Reward design: sparse reward, reward hacking, shaping | Reward preset | Open mat, 3 x 40k | measured, behaviour to verify |
| 5 | How far ahead (`discount-factor`) | Discount factor γ, effective horizon | γ | Open mat 2 x 40k, detour floor 2 x 40k (#45) | measured |
| 6 | What the robot expects (`value-map`) | Value function, Bellman backup, policy | Goal position, view toggle | Stone garden, 60k | theory, gated on a measured map |
| 7 | Learning from old experience (`dqn-vs-ppo`) | On-policy (PPO) vs off-policy replay (DQN) | Algorithm | Open mat, 40k + frozen test | structural claim; result branches |
| 8 | One run lies (`seeds`) | Seeds, variance, fair comparison | Seed | Open mat, 40k (+3 optional) | measured |
| 9 | A floor it has never seen (`generalization`) | Generalisation, held-out test, domain randomisation | Training floors | Stone garden, 2 x 60k + frozen test | measured direction, gated |
| 10 | Your first challenge (`first-challenge`) | Synthesis | All unlocked controls | Stone garden, 100k + frozen test | calibrate |

### Shared lesson mechanics

- **Screens:** goal, at most one guess (predict), run, change, run, explain, verdict, check, done (#61; `lib/course/step-order.ts` holds the rule, `scripts/course-step-order-smoke.ts` checks it). Each screen has at most two sentences, three where it says a term in plain words for the first time; an explain screen 2 to 5. The per-lesson screen lists below predate #61; the lesson files hold the current order.
- **Vocabulary on screen:** an episode is a **try**; a **training run** is one fixed-budget learning session. The copy never uses "run" for an episode.
- **Training runs:** fixed sample budget, fresh policy, the lesson's fixed seed (1337 unless stated), automatic pause at the budget, JS CPU backend pinned (the "auto" backend choice and WebGPU numerics would change the measured result). The chart shows success over steps; the next run is drawn over the faded earlier one.
- **One metric:** training success is the share of goals over the last 100 tries of a training run. Tests (Lessons 7, 9, 10 and the medals) are a **frozen evaluation**: no learning, no action noise (PPO mean action, DQN argmax), fixed test seeds. Training success includes exploration noise; the course says so in Lesson 9. The planner numbers below use the last 250 episodes; they guide the design, the final copy is re-measured with this metric, in the browser, on the lesson seed.
- **Predictions:** 2 or 3 choices, chosen before Run is enabled. The verdict sets the guess next to what happened and says why; it never says right or wrong (#61).
- **Placeholders** in the copy (`{a}`, `{b}`) are the learner's own numbers.
- **Robot name:** Lesson 1 asks for a name (default "Robo"). It appears in the copy and on share cards. Local only.
- **Recall:** none at a lesson's start (#61); a repeat may close a lesson.
- **Controls appear one at a time.** A control met in a lesson returns in later lessons only where the lesson needs it, and in the lab.

### Lesson 1 · Trial and error

- **Concept:** each step the robot observes (60 LiDAR distances, goal distance and direction, its last speeds, time left), acts (wheel commands) and receives a reward. A try ends at the goal, at a wall, or at the time limit. Learning shifts the driving toward more reward.
- **Setup:** Open mat, TurtleBot 3, PPO product defaults, seed 1337, 40,000 steps.
- **The learner changes:** first he drives one try himself in robot view (keys or touch stick; the map is dimmed, only LiDAR rays and the goal arrow show), with a live reward ticker. Then he names the robot and presses Train.
- **He sees:** his own reward ticking (+ for progress, a small cost per step, −12 for a crash, +18 at the goal). Then the robot's tries replay with the try total and end reason, and the success line rises from zero.
- **Aha:** nobody showed it the way. It kept what paid.

| Screen | On-screen text |
| --- | --- |
| Goal | "Drive the robot to the goal. You only see what it sees: laser distances and an arrow to the goal." |
| After the drive | "That number is your reward: points for getting closer, a penalty for crashing. The robot gets the same points and nothing else." |
| Predict | "{name} has never driven. After 40,000 practice steps, it reaches the goal…" almost never / **sometimes** / almost every time |
| Run | "Every try ends at the goal, at a wall, or when time runs out." Event: "First goal! Try {n}." |
| Verdict | "It reached the goal in {a} % of its last 100 tries. Nobody showed it the way: it kept what earned points." |
| Check | "Where did {name}'s driving come from?" We programmed the route / **It tried actions and kept what earned points** / It copied your drive. Feedback: "It never saw your drive. It learned from its own reward, try after try." |
| Done | "Observe, act, get reward, and shift the driving toward more reward. That loop is reinforcement learning." |

- **Evidence:** product defaults at 40k on Open mat, last 250 episodes: 25, 0, 47, 49, 54 % (seeds 1337, 17, 29, 47, 101). Calibrate the three choices with the lesson metric so that the answer on seed 1337 in the browser is the bold one.

### Lesson 2 · How big a step

- **Concept:** the learning rate scales each gradient step. Too small barely changes the policy; too large changes it more than the data supports.
- **Setup:** Open mat, seed 1337, 40,000 steps per run, each run from scratch. Mediocre default: 0.00005. Lesson-only logarithmic slider from 0.00005 to 0.02 (PPO's lab maximum is 0.001 and `normalizeTrainingConfig` clamps above it, so the lesson needs its own bypass).
- **The learner changes:** the learning rate.
- **He sees:** run A flat near zero, run B climbing. A "change per update" meter (PPO's approximate KL from `ppoUpdateDiagnostics`) next to the chart.

| Screen | On-screen text |
| --- | --- |
| Goal | "{name} learns with tiny steps. Each update nudges its driving only a little." |
| Predict | "Make each learning step 20 times bigger. With the same 40,000 steps, it will…" **learn faster** / learn the same / stop learning |
| Change | "Slide the learning rate up to 0.001, then train again from scratch." |
| Verdict | "Same robot, same practice: {a} % → {b} %. Bigger steps let each try change its driving more." |
| Optional run C | "Bigger is not always better. Try 0.02." After: "0.02 reached {c} %, less than {b} % at 0.001. The meter shows why: one update changed the driving about {ratio} times as much, more than its tries could support." (Built in #27; the planned "0.00005 and 0.02 both fail" held on 2 of 5 seeds only.) |
| Check | "Each update changes the driving a lot, yet success stays low. What do you try first?" **Lower the learning rate** / Raise it / Train longer. Feedback: "Big changes per update that do not raise success are the classic sign of steps that are too big." |
| Done | "The learning rate sets how far one experience moves the robot. Too small is slow, too big is unstable." |

- **Evidence:** fresh 40k runs (second-half success): 0.00005 gives 0, 0, 16, 7, 16 %; 0.001 gives 67, 51, 91, 79, 78 %. Planner probe, 0.02 at 60k: 0, 0, 32, 48, 28 %. On seed 1337 run C looks like run A on the success chart (0 % both, 49 % vs 60 % crashes), which is why the meter carries run C. **To verify:** run C at 40k and the meter values for A, B and C. If the meter does not separate A from C clearly, drop run C. **Measured in #27** (lesson metric, last 100 tries, `experiments/course/learning-rate/`): A 0, 0, 9, 4, 9 %; B 62, 35, 79, 68, 80 %; C 0, 6, 31, 60, 37 %. Mean approximate KL per update: A 0.0012 to 0.0023, B about 0.016, C 0.14 to 0.54, so the meter separates all three on every seed and run C stays.

### Lesson 3 · Try something new

- **Concept:** exploration vs exploitation. PPO samples its wheel commands from a Gaussian around its best guess; σ is the width.
- **Setup:** Stone garden (fixed layout), seed 1337, 60,000 steps per run, from scratch. Mediocre default: σ 0.05.
- **The learner changes:** exploration σ.
- **He sees:** a trail fan of the last 20 tries. At σ 0.05 the trails are nearly one line. At 0.7 they fan out and some reach the goal.

| Screen | On-screen text |
| --- | --- |
| Recall | "Where does {name}'s driving come from?" It copies a demo / **It tries actions and keeps what earns reward** / It follows a map we drew |
| Goal | "{name} almost never tries anything new. It repeats its best guess with a tiny wobble." |
| Predict | "With almost no wobble, will it learn to reach the goal?" Yes, just slower / **No, it keeps repeating the same mistakes** / It learns faster |
| Run | "Watch the trails: every try follows nearly the same line." |
| Change | "Turn exploration up to 0.7. It will try wider moves around its best guess." |
| Verdict | "{a} % → {b} %. A robot that never tries anything new never finds out what works." |
| Check | "{name} already drives well. Should it keep exploring as much as at the start?" **Less, so it uses what it knows** / More / Always the maximum. Feedback: "Explore early, exploit later. PPO adjusts its own wobble during training: yours went from {s0} to {s1}." |
| Done | "No exploration, no discovery." |

- **Evidence:** planner probe, 60k, Stone garden: σ 0.05 gives 0 % on 5 of 5 seeds; σ 0.7 gives 31, 28, 44, 51, 46 %. Open mat shows the same (0 % vs 40, 8, 64, 65, 65 %).
- **Mechanism, to verify:** σ does two things in PPO. It sets exploration, and through the clipped objective it limits how far one update can move the mean action (roughly clip·σ), so σ 0.05 also means tiny policy steps. The slice runs a control (σ 0.05 with the widest clip and target-KL off) and logs trail spread and σ over training. If the control learns, the verdict names both effects.

### Lesson 4 · You get what you reward

- **Concept:** the reward is the only specification. A reward that pays too rarely gives nothing to learn from (credit assignment); a reward that "helps" can be gamed; a reward that pays for progress and takes it back on retreat cannot be farmed.
- **Setup:** Open mat, seed 1337, 40,000 steps per run, from scratch, three presets:
  - "Reward only at the goal": the existing sparse reward.
  - "Reward for being near": +(1 − distance / arena diagonal) every step, +18 at the goal, −12 for a crash, −2 at the time limit.
  - "Reward for progress": the product reward, 90 x (distance before − distance after) minus small step and turn costs.
- **The learner changes:** the reward preset (cards). The lab later offers the terms as a builder.
- **He sees:** success and mean reward in one chart; replays.

| Screen | On-screen text |
| --- | --- |
| Recall | "One update barely changes the driving. Which knob do you turn?" **Raise the learning rate** / Lower it / More exploration |
| Goal | "You are the boss now: you decide what earns points. First, give {name} points only when it reaches the goal." |
| Predict 1 | "With reward only at the goal, after 40,000 steps it will…" Learn the way / **Almost never reach it** / Learn faster than before |
| Verdict 1 | "{a} %. Random driving almost never hits the goal, so there is almost nothing to learn from." |
| Change 2 | "Help it: give points every moment it is near the goal." |
| Predict 2 | "What will it learn now?" Drive straight to the goal / **Never finish and wait for time to run out** / Crash on purpose |
| Verdict 2 | "Points went up, success stayed at {b} %. Reaching the goal ends the try and the points with it, so it plays safe until time runs out." |
| Change 3 | "Reward progress instead: points for every centimetre closer, taken back when it drives away." |
| Verdict 3 | "{c} %. Same robot, different reward." |
| Check | "Why can't {name} farm 'reward for progress' by driving back and forth?" **Driving away takes back the points coming closer earned** / It gets tired / The walls stop it. Feedback: "Points that depend only on where it was and where it is now add up to zero over any loop. This is the idea behind potential-based shaping." |
| Done | "The robot optimises what you reward, not what you meant." |

- **Evidence:** planner probe. Sparse: 0 % at 40k and 80k on all seeds, at γ 0.9 and 0.99. "Near": 0 % success at 40k and 80k on 5 of 5 seeds, 74 to 94 % of tries end at the time limit, mean try reward +133 to +146. Product reward at 40k: 25, 0, 47, 49, 54 %.
- **To verify for "near":** that the robot learned something rather than nothing. Measure path length, mean |turn rate|, and the "near" return of the learned robot against a goal-reaching robot. The arithmetic supports "plays safe": staying near pays up to about 1/(1 − γ) = 100 points discounted, finishing pays 18. It does not hover at the goal (0 % of time-outs end within 0.6 m). Pick the wrong choices only after this measurement, so that no distractor is what the robot actually does. Also verify that the reward line visibly rises during the run.
- **Shaping note:** the product term Φ(s′) − Φ(s) with Φ = −90·d equals Ng's γΦ(s′) − Φ(s) plus a per-step cost of −(1 − γ)·90·d′, which only rewards finishing sooner. Over a loop the undiscounted points cancel exactly; under discounting a closer-then-away wiggle nets +(1 − γ)·90·δ, about 0.016 points, which the step cost (0.024 per two steps) outweighs. The on-screen claim is about points as the learner sees them, which is exact. The textbook form learned much more slowly in budget (probe, 80k: 0, 0, 15, 8, 26 %; the probe also did not set Φ(terminal) = 0). In theory it keeps the optimal policy, so this is a learning-speed finding; keep the product form. Positive-only progress did not hack in budget (54 to 88 % at 80k) and is not used.

### Lesson 5 · How far ahead

- **Concept:** the return is Σ γ^t r_t. The effective horizon is about 1/(1 − γ) steps. A short horizon is cheaper to learn; a long one is needed when the best way pays only later, as round a wall on the straight line.
- **Setup part 1:** Open mat, seed 1337, 40,000 steps per run: γ 0.99 (product default) vs γ 0.8.
- **Setup part 2 (#45):** the detour floor (`lib/course/detour-floor.ts`): fixed start and goal 2.2 m apart, a 0.5 m wall 1 m in front of the start across the straight line, its lower end 0.12 m below it. Run C (γ 0.99) and run D (γ 0.8), 40,000 steps each; part 1's reward and settings, only the floor differs. The first attempt, "Dead end" (#32: U-shaped cups, 60k), failed its gate, see below.
- **He sees:** a horizon ring around the robot: 1/(1 − γ) steps x 0.22 m/s ÷ 12.5 Hz, about 9 cm at γ 0.8 and about 1.8 m at γ 0.99.

| Screen | On-screen text |
| --- | --- |
| Recall | "What does exploration buy a robot?" **It finds out what works** / Faster driving / Fewer crashes |
| Goal | "γ (gamma) sets how far ahead {name} counts its points. At 0.99 it looks about 8 seconds ahead, at 0.8 less than half a second." |
| Predict 1 | "On the open mat, which robot learns faster?" Far-sighted, γ 0.99 / **Short-sighted, γ 0.8** / No difference |
| Change | "Turn γ down to 0.8. The ring shrinks inside the robot: it now looks less than its own size ahead." |
| Verdict 1 | "Short-sighted wins here, {b} % vs {a} %. On an open floor, getting closer every step is already the best plan, so looking far ahead gains nothing and costs learning time." |
| Goal 2 | "Now a short wall stands between {name} and the goal. The straight line ends in it; the way round gets closer more slowly at first." (Not "must first drive away from it": on this floor the way round gets closer on every step.) |
| Predict 2 | "Behind the wall, which robot reaches the goal?" **Far-sighted, γ 0.99** / Short-sighted, γ 0.8 / No difference (not "Both": it is also right when neither gets round) |
| Run C | "γ 0.99 again: the ring reaches past the wall." |
| Change 2 | "Now γ 0.8 on the same floor." |
| Verdict 2 | "Far-sighted gets round the wall, {c} % vs {d} %." The explain screen before it says why (#68): the way round earns less at first, and the points behind the wall weigh far more at γ 0.99 (0.90 ten steps ahead) than at γ 0.8 (0.11). Its "only" needs the gate on the learner's numbers (γ 0.99 at least 50 %, γ 0.8 at most 10 %); a smaller lead reads "Far-sighted does better here, {c} % vs {d} %." |
| Check | "On an open floor, which γ would you pick to learn fast?" **A short horizon, γ 0.8** / The longest, γ 0.999 / It makes no difference. Feedback: "When every step closer is already the plan, a short horizon learns faster. You measured it: {b} % vs {a} %." (Replaces "When does a high γ matter most? **When the way to the goal first leads away from it**", which only part 2 would back.) |
| Done | "γ trades patience against learning speed. Choose it for the path, not by habit." |

- **Evidence part 1:** planner probe, 40k: γ 0.8 gives 70, 50, 81, 81, 80 %; γ 0.99 gives 25, 0, 47, 49, 54 %. At 80k: 99, 93, 100, 100, 100 % vs 66, 36, 75, 83, 81 %. Stone garden 80k shows the same direction (64 to 72 % vs 48 to 64 %).
- **Confound, for the doc, not the screen:** the product shaping does not contain γ, so changing γ also changes the effective reward (the per-step distance cost −(1 − γ)·90·d is −18·d at 0.8 and −0.9·d at 0.99), the GAE trace γλ (about 4 vs 17 steps) and the scale of the value targets. The on-screen reason stays at what is certainly true: on an open floor a greedy plan is already optimal.
- **Part 2 is not measured.** Indirect evidence: Office Floor at 160k gives 0 % for γ 0.8 on 5 of 5 seeds and 4, 0, 54, 0, 54 % for γ 0.99. **Gate:** the Dead end map ships only when γ 0.99 beats γ 0.8 by at least 30 points on at least 4 of 5 seeds within 60k steps. Fallback after three map iterations: part 2 shows two pre-trained robots, labelled as such.
- **Measured (#32): part 2 failed its gate, and the fallback does not hold either.** Lesson metric, 40k, part 1: γ 0.8 gives 98, 70, 100, 100, 99 %; γ 0.99 gives 43, 0, 58, 65, 70 %. Three Dead end maps (U-shaped cups from 1.6 m down to 0.8 m tall) gave 0 to 5 % for both γ at 60k, with 92 to 100 % of tries ending at the wall; the same floor without a wall reaches 89 to 100 % at γ 0.8. On the shallowest cup, γ 0.99 gets around on seed 1337 only (96 % at 200k, 69 % at 500k, 0 % on the other four seeds; γ 0.8 0 % everywhere). Pre-trained robots would back the claim on 1 of 5 seeds, so Lesson 5 ships with part 1 only and a check question that part 1 measures ("On an open floor, which γ would you pick to learn fast?"). The tables are in `experiments/course/discount-factor/README.md`; a new part 2 needs another lever (reward, map or budget). Lesson 7's recall asked the old part 2 question; #34 gave it new words that part 1 backs.
- **Measured (#45): part 2 is back, on a detour floor.** Lever (b): the floor alone changes, with part 1's reward, settings and 40k budget. Gate: on seed 1337 and on at least 4 of 5 seeds, γ 0.99 at least 50 % and γ 0.8 at most 10 %. Eight candidate maps (bound 12); the eighth, a 0.5 m wall with its lower end 0.12 m below the straight line and the goal 1.08 m behind it, passes on 5 of 5 seeds: γ 0.99 gives 51, 59, 64, 75, 70 %, γ 0.8 gives 0 % on every seed. Walls near the goal or near the start, and the cups of #32, trapped both γ. The way round gets closer on every step, only more slowly, so the copy no longer says the robot "must first drive away". Lesson 7's recall builds on part 1 and stays. The candidate table is in `experiments/course/discount-factor/notes.md`.

### Lesson 6 · What the robot expects

- **Concept:** the value V(s) is the expected discounted return from a spot under the current policy and the current reward; PPO's critic learns it by bootstrapping: reward now plus γ times the value of the next spot. The policy is what the actor does from there.
- **Setup:** Stone garden (fixed layout), seed 42, 60,000 steps, PPO defaults with rewards normalised (`normalizeRewardMagnitude: true`, #49).
- **The learner changes:** he taps a prediction on the map, drags the goal, and toggles between Values and Routes.
- **He sees:** a value heatmap (critic output for synthetic observations on a grid, robot facing the goal, full time left), refreshed about every 2 s while it trains. Measured (#49): with normalised rewards it takes shape, see below. Routes: short deterministic rollouts from 12 grid points.

| Screen | On-screen text |
| --- | --- |
| Recall | "Reward only at the goal failed. Why?" **Random driving almost never reached it** / The reward was too big / It explored too much |
| Goal | "Colour shows how much reward {name} expects to collect from each spot on. Rewards are scaled down here to keep learning steady, so it counts in small units, not points. It draws this map itself while it learns." |
| Predict | "Each step closer to the goal is rewarded. Once {name} has trained, it will expect the most reward…" **far from the goal** / next to the goal / about the same everywhere. (Replaces the tap on the map: tapping reads a spot's value instead.) |
| Run | "Watch the map while it trains: brighter means more reward expected from that spot." |
| Verdict | "At the start {name}'s map ran from {s0} to {s1}. Now it expects {min} at its darkest spot, {d} m from the goal, and up to {max} at its brightest, {b} m away. Far from the goal more steps of progress are still to come, so more reward." (Not shipped, failed its gate on 5 of 5 seeds: "Darkest next to the blocks, where a crash is likely.") |
| Bellman | "Each spot learns from the next: its value is the reward for one step plus γ (0.99) times the value of where it lands." |
| Change | "Drag the goal somewhere new. The map is worked out again for the new goal: every spot as {name} would sense it there, facing the goal." (Not shipped: "The map follows, because {name} judges a spot by what it senses there.") |
| Routes | "Switch to Routes: each line is where {name} would drive from that spot in 3 seconds, without any wobble." |
| Check | "A spot's value is the reward for one step plus γ times the value of where it lands. What does it count?" **The reward still to come from there** / The reward collected so far / How often it was there. Feedback: "Value is expected future reward under the reward you set: what is still to come, not what is already won." (Replaces "A spot far from the goal glows bright. Why?": the predict and verdict screens already ask and answer it.) |
| Done | "The value map is the robot's forecast. The policy is the plan that follows from it." |

- **Theory:** driving straight at full speed under "reward for progress", V is about 150 at 5 m and about 80 at 1 m from the goal (γ 0.99), so value rises with distance; crash risk pulls it down near blocks. This inverts the beginner's guess "near the goal is best", which makes it a strong prediction. **Gate:** measure the map on the lesson seed (1337 until #49, 42 since) at 60k (where the brightest and darkest cells are, and whether it follows a dragged goal). The verdict and the drag screen ship only as measured; otherwise the copy describes what the map shows.
- **Technical:** the policy snapshot covers only the actor (`policySnapshot()` in `lib/ppo-cpu-engine.ts` and `lib/ppo-webgpu-engine.ts`); the critic needs the same export. DQN uses max Q. The lesson normalises rewards, so the critic predicts scaled return; the colour scale is fixed at 0 to 4 for the whole run.
- **Measured (#33, history: option A, PPO defaults, superseded by #49 below): the gate failed, so the vision's verdict, drag sentence and check were not shipped.** With PPO defaults at 60k the critic barely tells spots apart. On seed 1337 it expects 43 to 51 points, darker only within about 1.5 m of the goal; on seeds 17, 29, 47 and 101 the whole floor lies within 0.3 points (49.7 to 49.9, 51.4, 48.0, 51.6). The brightest cell is never far from the goal (1.6 to 3.3 m) and the blocks do not pull the value down. Cause: the critic's last tanh layer saturates, so its output stays near the sum of its output weights for every state (seed 29: 51.42 to 51.43 on 3,000 states of frozen driving), far below the roughly 300 points a try earns. What holds on 5 of 5 seeds ships instead: the fresh critic expects about 0 points everywhere, the trained one more from every spot, and it barely tells spots apart (darkest cell within 20 % of the brightest). The prediction becomes "the points it expects will… **rise everywhere** / rise in some spots only / stay about the same", tapping reads a spot's value, the drag screen and Routes describe the mechanism only, and the check asks what a value counts (**the points still to come**). The colour scale is fixed at 0 to 60 points for the whole run, so the map brightens as it learns and a flat map stays flat. A lever, not taken: reward normalisation (`normalizeRewardMagnitude: true`) brings back "value rises with distance" and "darkest at the goal" on 5 of 5 seeds, but the blocks still do not darken it on seed 1337, the critic then predicts scaled units instead of points, and seed 1337 trains to 34 % instead of 57 %. Numbers and the probe: `experiments/course/value-map/README.md`. Lesson 8's recall asked about the bright far spot; #34 gave it new words that match the shipped map.
- **Measured (#49): option B ships.** With `normalizeRewardMagnitude: true` the map takes shape: on the lesson seed 42 and on 17, 29, 47 and 101 the value about 5 m from the goal is above the value about 1 m away (3.3 to 3.5 against 2.0 to 2.2), the brightest cell sits 5.4 m from the goal and the darkest 0.2 m (5 of 5). Blocks still do not darken it, so no screen says so. Seed 1337 trained to 34 % under it, so the lesson moved to seed 42 (79 %, map 0.7 to 3.8), picked from 15 new candidates (17, 29, 47 and 101 qualify as well but are the benchmark seeds; `experiments/course/value-map/notes.md`). Lesson 8's recall is back to the bright far spot.

### Lesson 7 · Learning from old experience

- **Concept:** one idea only: reusing experience. PPO is on-policy: it learns from its newest 512 steps for 2 epochs, then discards them. DQN is off-policy: it keeps the last 12,000 steps and samples 64 every 8 steps, so each step is learned from about 8 times.
- **Setup:** Open mat, seed 1337, DQN defaults, 40,000 steps live. Then a frozen test of 50 tries for both DQN and the learner's PPO robot from Lesson 1 (or the precomputed seed-1337 PPO policy).
- **The learner changes:** the algorithm.
- **He sees:** a replay-memory meter for DQN and PPO's rollout bar emptying after each update. During replays, DQN shows one bar per command with the chosen one highlighted and random ε picks marked; PPO shows its move as a fuzzy cone.

| Screen | On-screen text |
| --- | --- |
| Recall | "Why did the short-sighted robot learn faster on the open mat?" **Every step closer was already the best plan** / It drove faster / It crashed less. (Replaces "When does a high γ matter most? **When the way to the goal first leads away from it**", which only Lesson 5 part 2 would back.) |
| Goal | "PPO learns from its newest 512 steps, then throws them away. DQN keeps its last 12,000 steps in a memory and learns from them again and again." |
| Predict | "With the same 40,000 steps, which one learns from each step more often?" PPO / **DQN** / Both the same |
| Run | "The bars are DQN's scores for each command; it takes the highest. A grey bar marks a random pick (ε)." |
| Test | "Now a fair test: both robots drive 50 tries with no randomness." |
| Verdict | Starts with "DQN learned from each step about 8 times, PPO 2 times." (graded: **DQN**), then branches on the test with the course's 10-point threshold. |
| Verdict, PPO ahead | "In the test PPO reached {a} %, DQN {b} %. Reusing memories helps only once they are good: at 40,000 steps DQN still picks a random command about a third of the time." |
| Verdict, DQN ahead | "In the test DQN reached {b} %, PPO {a} %. Learning from every step about 8 times made the difference." + the training sentence below |
| Verdict, no clear winner (shipped on seed 1337) | "In the test DQN reached {b} %, PPO {a} %: no clear winner." + "DQN scored only {t} % in training: that number counts its random picks." (the training sentence only when the test is at least 10 points above training) |
| Check | "Which one can learn again from a try it made 5,000 steps ago?" **DQN, from its memory** / PPO / Neither |
| Done | "On-policy learns only from what it just did. Off-policy can also learn from older experience." |

- **Evidence:** structural (config defaults: `ppoRolloutSteps` 512, `ppoEpochs` 2, `dqnReplayCapacity` 12,000, `dqnBatchSize` 64, `dqnLearnEverySteps` 8; ε falls linearly from 1 to 0.05 over 60k, about 0.37 at 40k). Training success in the planner probe (includes ε): at 40k PPO 25, 0, 47, 49, 54 % vs DQN 20, 15, 17, 21, 26 %; at 80k PPO 66, 36, 75, 83, 81 % vs DQN 52, 53, 52, 56, 52 %. Which one wins the frozen test is not measured, so the verdict branches.
- **To verify:** trainability of the 40k DQN run on a mid-range phone (a DQN step costs about 3 times a PPO step in Node). If it takes more than 45 s, show the precomputed seed-1337 run and train live only on request.
- **Measured (#34): no clear winner on the lesson seed, so the verdict says so.** Lesson metric, 40k, run A is Lesson 1's PPO run, run B the lab's DQN defaults (ε from 1): training success PPO 43, 0, 58, 65, 70 % vs DQN 27, 18, 20, 26, 31 %. Frozen test, 50 tries on held-out floors 9001 to 9005: PPO 94, 2, 100, 100, 100 % vs DQN 100 % on all five seeds. DQN is never behind; it leads by 10 points or more only on seed 17 (PPO never reached the goal there), so "made the difference" is not what 4 of 5 seeds show. What holds on 5 of 5: DQN tests at least 69 points above its training success, because training success counts its random picks (ε 0.37 at 40k). The verdict therefore branches three ways (PPO ahead, DQN ahead, no clear winner within 10 points) and adds the training sentence. Run A replaces "the learner's Lesson 1 robot": the engine is deterministic, so retraining Lesson 1 on seed 1337 gives exactly that robot, and it shows PPO's cone and rollout bar live. A slow device takes both runs precomputed with their policies (`public/course/dqn-vs-ppo/`). Tables: `experiments/course/dqn-vs-ppo/README.md`.

### Lesson 8 · One run lies

- **Concept:** training is random; a seed fixes the randomness. Fair comparisons use the same sample budget and many seeds, and report the spread.
- **Setup:** Open mat, PPO defaults, 40,000 steps, seed 17 against the learner's Lesson 1 run on seed 1337. Optional: three more seeds live, or the precomputed band.
- **The learner changes:** the seed.
- **He sees:** five thin curves and their median.

| Screen | On-screen text |
| --- | --- |
| Recall | "A spot far from the goal glowed bright on the value map. Why?" **More steps of progress were still to come from there** / The robot had been there most often / It was next to a block. |
| Goal | "Training rolls dice: where {name} starts and which moves it tries. A seed fixes the dice." |
| Predict | "Run A repeats Lesson 1 on seed 1337. Same settings, new seed: will Run B land within 10 points of it?" Yes / **No** |
| Change | Seed cards 17, 29, 47, 101: "Pick a new seed. Nothing else changes." |
| Verdict | "Seed {s}: {b} % against {a} % on seed 1337. Nothing changed but the dice." |
| Band | "All five seeds, trained ahead of time with the same settings: from {min} % to {max} %. The median of five, {median} %, is a fairer summary than any single run." (Replaces "Train three more seeds": the band is precomputed, the learner's two runs lie on it.) |
| Check | "A friend tried learning rate 0.001 once and it beat 0.0005. Your advice?" Switch now / **Run both on several seeds first** / Lower is always safer |
| Done | "Compare at the same number of steps and on many seeds. One run is an anecdote." |

- **Evidence:** planner probe, 40k, last 250 episodes: 25, 0, 47, 49, 54 % for seeds 1337, 17, 29, 47, 101. Seed 1337 differs by more than 10 points from each of the other four, so "No" holds for any second seed.
- **Measured (#34):** lesson metric, 40k: 43, 0, 58, 65, 70 %. Spread 70 points (the claim needs 20); seed 1337 is 15 to 43 points from every other seed, so "No" holds for each seed card. Run A is Lesson 1's run (same settings, seed and budget) and trains live, so the lesson has the usual two-run shape; the band is the benchmark's run B on all five seeds with its median (58 %). Tables: `experiments/course/seeds/README.md`.

### Lesson 9 · A floor it has never seen

- **Concept:** a policy can overfit to its training environment. Test on held-out environments with a frozen policy. Training on varied environments (domain randomisation) makes the practice score an honest forecast of the test score.
- **Setup:** Stone garden, seed 101 (1337 until #104). Robot A trains 60,000 steps on the fixed layout; robot B trains 60,000 steps with "Randomize every episode" (live, or a labelled checkpoint on slow devices). Both take a frozen test on the same 50 held-out randomised layouts whose seeds never appear in training.
- **The learner changes:** the training floors (one fixed vs a new random one every try).
- **He sees:** practice score and test score as two bars per robot.

| Screen | On-screen text |
| --- | --- |
| Recall | "Which algorithm can learn again from older tries?" **DQN** / PPO / Neither |
| Goal | "{name} practises on one floor. A real robot never gets the same floor twice." |
| Predict | "It scores {a} % on its practice floor. On 50 floors it has never seen, it will score…" About the same / **Much lower** / Higher |
| Verdict | "{a} % → {b} %. It memorised where the blocks are instead of learning to dodge them." |
| Change | "Train a second robot, same steps, on a different random floor every try." |
| Verdict 2 | "Lower on practice, but its practice score now predicts its test score: {c} % and {d} %." If the gate below holds, add: "And it beats the first robot on new floors." |
| Check | "{name} scores high on its practice floor. Before you run it in your kitchen, what should you do?" **Test it on floors it never trained on** / Trust the practice score / Train longer on the same floor. Feedback: "Robot A scored high on its practice floor and dropped on new ones: it had memorised the floor. Only a test on floors it never trained on shows what carries over." (Asking "how should you train it?" with variety as the answer would rest on the failed gate of #35.) |
| Done | "Test on what you did not train on. Variety in training makes the practice score honest." |

- **Evidence:** planner probe (the test window was the first 100 tries after a layout switch while still learning, not a frozen test). Fixed layout 60k: practice 56, 50, 56, 64, 64 %, new layouts 22, 18, 15, 18, 19 %: the drop holds on 5 of 5 seeds. Randomised training 80k: practice 18, 31, 32, 25, 28 %, new layouts 19, 33, 33, 27, 30 %: practice predicts test on 5 of 5 seeds. "Beats the first robot on new floors" fails on seed 1337 (19 % vs 20 to 22 %), so it is gated: at least 10 points better in the frozen test on at least 4 of 5 seeds at equal budget.
- **To verify:** trainability on a mid-range phone for two 60k runs.

### Lesson 10 · Your first challenge

- **Concept:** none new. The learner combines what he learned.
- **Setup:** Stone garden challenge, all controls from Lessons 2 to 8 unlocked (learning rate, exploration, reward preset, γ, algorithm). Budget 100,000 steps. The medal is decided by a frozen test on 250 fixed test tries, like the leaderboard, so re-rolling the seed only helps if the robot really drives better.

| Screen | On-screen text |
| --- | --- |
| Goal | "Everything you learned is unlocked. Win a medal on Stone garden within 100,000 steps." |
| Predict | "Which setting will you change first, and why?" (free choice, no right answer; it prompts a self-explanation) |
| Done | "You graduated. The lab has every setting, seven challenges with medals, and your best runs." |

- **Calibrate:** product defaults reach 48 to 64 % training success at 80k, γ 0.8 reaches 64 to 72 %. Gold must be reachable by a learner who applies the lessons, and not by defaults.

## 4. Site structure

| Route | What it is |
| --- | --- |
| `/` | Landing. A pre-trained robot drives to the goal within 2 s of first paint (evaluation only, no training). Headline "Build. Tune. Train. Watch it learn." Primary action "Start Lesson 1 · 2 min". A returning learner sees "Continue: Lesson {n} · {title}". Secondary: "I know RL: open the lab". |
| `/learn` | The path: ten lessons in a line with checkmarks, title, concept, minutes. Below: the seven challenges with medals. |
| `/learn/<slug>` | One lesson. Arena first, lesson card, the one control, the run chart. Each lesson is a shareable URL. |
| `/lab` | Today's workspace: Train, Tune and Build tabs, all challenges, level editor, best runs. Settings met in lessons come first; the rest sit under "All settings" with "Learn this in Lesson {n}". |

- **Lesson page, desktop:** arena left and large, the card and the control on the right, the chart under the arena.
- **Lesson page, phone:** arena full width at the top, the card below, one sticky primary button (Predict, Train, Next). While a run plays, the card shrinks to one line so the arena stays visible. The arena keeps 6 x 3 m, which is what the measurements used; the robot gets a minimum drawn size.
- **Challenges:** the seven levels are renamed "Challenge" in the UI copy (types and wire formats stay, so leaderboard contracts and replays keep working). Each challenge has bronze, silver and gold, decided by a frozen test within a step budget. The browser checks it and stores it locally. Switchbacks gets no medal until it is learnable in budget (planner probe: 0 % at 160k for both γ values; the closed PR #15 found 0 of 24).
- **Best runs:** the visitor's own results over 250 fixed episodes, stored in the browser. They appear in the lab and on challenge cards ("My best: {n} %"); "Test for my best runs" is prominent after a medal.
- **Sharing:** the lesson-complete card shares text plus the lesson URL, for example "{name} found a loophole in my reward in Lesson 4, then learned to reach the goal: {b} % → {c} %. trainarobot.run/learn/reward-hacking". The existing best-run clip export stays. Replay permalinks remain #3.
- **Robot fantasy:** the learner names the robot in Lesson 1; it drives in every lesson; Lesson 9 frames the step towards a real robot; the lab's Build tab completes "Build. Tune. Train. Watch it learn."

### Progress without an account

- One localStorage key, `train-a-robot:course`, versioned: the robot name, per lesson the status, the prediction and the before/after numbers, and the medals. No ID, no timestamps, never sent anywhere.
- The first write happens when the learner starts a lesson, never on page load. That keeps it inside § 25 Abs. 2 Nr. 2 TDDDG as a function the user requested (DSK OH Digitale Dienste 2024, Rn. 70 to 80). The privacy page already lists each local key this way and gets one more line.
- Migration: `train-a-robot:tutorial = done` marks Lesson 2 as done; `skipped` marks nothing.

## 5. Compute budget

| Measurement | Value |
| --- | --- |
| Live site, desktop with 16 threads, headless Chromium, 4 rollout workers, JS CPU | 40,000 steps in 5.6 to 6.1 s; 5,900 to 6,700 steps/s |
| Headless Chromium on a virtual machine | 40,000 steps in about 15 s |
| Node, one thread, planner probe | PPO 40k in about 4 s; DQN about 3 times slower per step |
| Mid-range phone | **not measured** |

Rules:
- Budgets stay in steps, so the science does not depend on the device.
- The run controller measures steps per second in the first 3 s. If the projected run takes more than 45 s, it offers "Use a robot trained for you" (a bundled checkpoint, labelled as such) next to "Keep training".
- Lessons with 60k runs (3, 5 part 2, 6, 9), the DQN run (7) and the challenge (10) ship with checkpoints for that fallback.
- Heatmaps, routes and trail fans must not cost the trainer more than 5 % of its steps per second.
- Slowing the page through the Chromium debugging protocol does not slow the training workers (tested), so a phone time needs a real device.
- Fast start: the landing needs only the canvas and a checkpoint of a few kilobytes. The trainer worker loads when a lesson starts (today about 0.6 to 2 s).

## 6. What changes vs today

| Today | New |
| --- | --- |
| The workspace is the front door | The landing shows a trained robot, then Lesson 1; the workspace becomes the lab |
| One tutorial on the learning rate, told answer | Ten lessons, each with a prediction, fixed-budget runs and a check |
| Runs continue until the visitor pauses | Lesson runs stop at their budget; comparisons at equal steps and seeds |
| A reset changes the policy seed; "auto" may switch to WebGPU | Lessons pin seed and backend; the seed is a concept and a control (Lesson 8) |
| Levels called "Lesson" and "Challenge" | Lessons teach, challenges grade with medals from a frozen test |
| About 35 settings visible after the tutorial | Settings unlock lesson by lesson; "All settings" for experts |
| Mean reward without context | Reward introduced in Lesson 4 next to success |
| No visualisation of what the agent believes | Trails, horizon ring, value map, routes, action bars |
| No progress | Local path progress and medals, no account |

## 7. Success metrics

The site has no server and counts nothing. Feedback comes from the issues on GitHub.

## 8. Risks

- **A lesson contrast does not hold in the browser.** Each lesson ships with a benchmark README in `experiments/course` plus the numbers from its own Playwright run on the lesson seed; the copy follows the numbers, and uncertain outcomes branch.
- **Phones are slower than hoped.** The speed guard and checkpoints cover it.
- **The Dead end map does not separate γ in budget.** Hard gate, fallback defined. Happened (#32): Lesson 5 shipped with part 1 only; #45 brought part 2 back on a detour floor that passes the gate at part 1's budget.
- **The value map does not look like the theory.** Gate; the copy describes the measured map.
- **`app/page.tsx` (1,534 lines) grows further.** Slice 2 moves the trainer session out first; new lesson logic lives in `lib/course/` and `components/course/`.
- **Engine changes invalidate measured copy and precomputed data.** A smoke fails when the engine fingerprint changes without regenerated lesson data.

## Appendix A: planner probe

- Script: a throwaway benchmark with config overrides and a wrapped reward. Node 22, JS CPU, 4 rollout environments, product environment, the trainer's seed derivation for session 0. Seeds 1337, 17, 29, 47, 101.
- Values: training success over the last 250 episodes at the given budget unless stated. They guide the design; every lesson re-measures with its own benchmark and in the browser.

| Configuration | Level, steps | Success per seed (%) | Notes |
| --- | --- | --- | --- |
| Product defaults | Open mat, 40k | 25, 0, 47, 49, 54 | |
| Product defaults | Open mat, 80k | 66, 36, 75, 83, 81 | |
| Learning rate 0.02 (clamp bypassed) | Open mat, 60k | 0, 0, 32, 48, 28 | crashes 19 to 54 % |
| Learning rate 0.005 (clamp bypassed) | Open mat, 60k | 52, 66, 60, 73, 72 | |
| σ 0.05 | Stone garden, 60k | 0, 0, 0, 0, 0 | crashes 5 to 60 % |
| σ 0.7 | Stone garden, 60k | 31, 28, 44, 51, 46 | |
| σ 1.0 | Stone garden, 60k | 36, 40, 49, 46, 49 | |
| σ 0.05 | Open mat, 60k | 0, 0, 0, 0, 0 | |
| σ 0.7 | Open mat, 60k | 40, 8, 64, 65, 65 | |
| Reward "Reward for being near" | Open mat, 40k / 80k | 0 on all seeds at both | 74 to 94 % time-outs at 80k, mean reward +133 to +146 |
| Reward positive progress only | Open mat, 80k | 60, 54, 88, 80, 72 | no hack in budget |
| Reward γΦ(s′) − Φ(s), Φ = −90·d | Open mat, 80k | 0, 0, 15, 8, 26 | Φ(terminal) not zeroed |
| Sparse reward, γ 0.9 and 0.99 | Open mat, 40k / 80k | 0 on all seeds | |
| γ 0.8 | Open mat, 40k / 80k | 70, 50, 81, 81, 80 / 99, 93, 100, 100, 100 | |
| γ 0.8 and 0.9 | Stone garden, 80k | 64 to 72 and 62 to 71 | |
| γ 0.8 | Office Floor, 160k | 0, 0, 0, 0, 0 | |
| γ 0.99 | Office Floor, 160k | 4, 0, 54, 0, 54 | |
| γ 0.8 and 0.99 | Switchbacks, 160k | 0 on all seeds | about 100 % crashes |
| DQN, ε from 1 | Open mat, 40k / 80k | 20, 15, 17, 21, 26 / 52, 53, 52, 56, 52 | training success includes ε |
| DQN, ε 0 | Open mat, 80k | 97, 97, 26, 92, 49 | faster on 3 seeds, stuck on 2 |
| DQN, ε from 1 | Stone garden, 80k | 38, 40, 38, 41, 37 | PPO: 48, 49, 62, 64, 60 |
| Fixed layout, then new layouts | Stone garden, 60k + 15k | practice 56, 50, 56, 64, 64; new 22, 18, 15, 18, 19 | last and first 100 episodes, still learning |
| Fixed layout, then new layouts | Stone garden, 80k + 20k | practice 56, 60, 70, 59, 61; new 20, 25, 15, 19, 14 | same |
| Randomised, then new layouts | Stone garden, 80k + 20k | practice 18, 31, 32, 25, 28; new 19, 33, 33, 27, 30 | same |

## Appendix B: sources

- Crouch, Fagen, Callan, Mazur (2004), Classroom demonstrations: learning tools or entertainment? Am. J. Phys. 72, 835. https://mazur.harvard.edu/presentations/classroom-demonstrations-learning-tools-or-entertainment
- St. Hilaire, Chan, Ahn (2024), pretesting meta-analysis. https://par.nsf.gov/servlets/purl/10511812
- Kornell, Hays, Bjork (2009), unsuccessful retrieval attempts enhance learning. https://pubmed.ncbi.nlm.nih.gov/19586265/
- Roediger, Karpicke (2006), test-enhanced learning. https://psychology.ecu.edu/wp-content/pv-uploads/sites/216/2019/03/Roediger-Karpicke-2006.pdf
- Mayer, Cambridge Handbook of Multimedia Learning (2014), segmenting, coherence, signalling. https://cambridge.org/core/books/cambridge-handbook-of-multimedia-learning/principles-for-managing-essential-processing-in-multimedia-learning-segmenting-pretraining-and-modality-principles/DD24C2F48B9B1277CE59F78276110258
- Wisniewski, Zierer, Hattie (2020), the power of feedback revisited. https://www.frontiersin.org/articles/10.3389/fpsyg.2019.03087/full
- Hohman et al. (2020), Communicating with Interactive Articles, Distill. https://distill.pub/2020/communicating-with-interactive-articles/
- Bret Victor, Explorable Explanations, Ladder of Abstraction, Learnable Programming. https://worrydream.com/ExplorableExplanations/ · https://worrydream.com/LadderOfAbstraction/ · https://worrydream.com/LearnableProgramming/
- Nicky Case, How I make explorable explanations. https://blog.ncase.me/how-i-make-an-explorable-explanation/
- Smilkov et al. (2017), Direct-manipulation visualization of deep networks (TensorFlow Playground). https://arxiv.org/abs/1708.03788
- Karpathy, REINFORCEjs. https://cs.stanford.edu/people/karpathy/reinforcejs/
- OpenAI Spinning Up, Key Concepts and research advice. https://spinningup.openai.com/en/latest/spinningup/rl_intro.html · https://spinningup.openai.com/en/latest/spinningup/spinningup.html
- Hugging Face Deep RL Course. https://huggingface.co/learn/deep-rl-course/unit0/introduction
- Henderson et al. (2018), Deep Reinforcement Learning that Matters. https://arxiv.org/abs/1709.06560
- Agarwal et al. (2021), Deep RL at the Edge of the Statistical Precipice. https://arxiv.org/abs/2108.13264
- Ng, Harada, Russell (1999), Policy invariance under reward transformations. https://mlanthology.org/icml/1999/ng1999icml-policy/
- Krakovna, Specification gaming examples in AI. https://vkrakovna.wordpress.com/2018/04/02/specification-gaming-examples-in-ai/ · DeepMind: https://deepmind.google/discover/blog/specification-gaming-the-flip-side-of-ai-ingenuity/
- AWS DeepRacer reward function examples. https://docs.aws.amazon.com/deepracer/latest/developerguide/deepracer-reward-function-examples.html
- Sulmont, Patitsas, Cooperstock (2019), what is hard about teaching machine learning. https://cs.mcgill.ca/~patitsas/publications/p948-sulmont.pdf
- Sinha, Kapur (2021), When problem solving followed by instruction works, Rev. Educ. Res. 91(5).
- Duolingo, the new home screen path. https://blog.duolingo.com/new-duolingo-home-screen-design/ · streaks: https://blog.duolingo.com/how-duolingo-streak-builds-habit
- Nielsen Norman Group, progressive disclosure. https://www.nngroup.com/videos/progressive-disclosure/
- Valve, Portal developer commentary. https://combineoverwiki.net/wiki/Developer_commentary/Portal
- DSK, Orientierungshilfe Digitale Dienste (v1.2, 2024). https://www.datenschutzkonferenz-online.de/media/oh/OH_Digitale_Dienste.pdf
