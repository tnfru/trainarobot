# Office layout generalization check

> Historical v7 result. The current v8 contract keeps Office Floor in its
> room-and-hall or open-plan office topology and exposes the former static
> `cubicle-slalom` family separately as level 7, Switchbacks.

This check answers one narrow question: can a controller that masters one
fixed Office Floor still score 100% when the office instance changes?

## Distribution contract

- At the time of this run, lessons 5 and 6 generated several constrained
  office families.
- Training seeds use the low half of the 32-bit seed space.
- The 32 fixed evaluation seeds use the high half and can never appear in the
  training stream.
- Layout generation is deterministic for lesson, arena, robot profile, and
  public seed.
- Every accepted floor passes a footprint-clear grid search. Office Rush also
  has to stay reachable at both motion extremes.
- Generation has 12 normal attempts and four deterministic compact attempts.
  If those constrained families cannot fit a valid selectable arena/robot
  combination, a final deterministic open-plan layout is validated before use.
  Generation cannot retry forever or crash a valid compact selection.
- Replays carry the exact office seed. The built-in office identity is v7, so
  a v6 policy cannot silently claim compatibility with this distribution.

The property suite covers 5 robot profiles, 7 compact-to-large representative
arenas, 32 training/held-out seeds, and both office lessons: 2,240 generated
instances. A second 13,500-case matrix covers the selectable dimension range,
both lessons, every robot, and public/training seed boundaries.

## Fixed-layout memorization baseline

The diagnostic controller memorizes the four world-space waypoints of one
6 × 3 m TurtleBot3 Office Floor. This is deliberately not PPO and not an
oracle for new layouts. It represents the failure mode of mastering one fixed
office by location rather than learning navigation.

| Evaluation set | Success | End reasons |
| --- | ---: | --- |
| Repeated memorized training layout | 12 / 12 (100%) | 12 goal |
| Fixed held-out layouts | 1 / 32 (3.125%) | 1 goal, 27 collision, 4 timeout |

All 32 held-out seeds produced unique floors spanning `rooms-and-hall` and
`cubicle-slalom`. The old kind of fixed-layout mastery therefore no longer
produces a trivial 100% held-out score.

This result does **not** measure PPO quality. It only proves that the held-out
office set detects a location-memorizing controller. PPO should be compared on
the same fixed seed set after training on the disjoint training stream.

## Run the current v8 successor

The current source no longer reproduces the historical v7 numbers above. Run
the successor check without an output path so the committed v7 artifact stays
unchanged:

```bash
npm run benchmark:office-generalization
npm run test:office-layout
```

The historical machine-readable v7 run remains in `results.json`. Save a current
v8 run only under a new filename.
