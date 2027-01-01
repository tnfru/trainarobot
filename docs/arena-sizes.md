# Physical arena sizes

The simulator uses a physical metre coordinate system. Arena width and height
are part of the environment, not a visual zoom setting. The built-in presets
are Compact (4 × 2 m), Standard (6 × 3 m), Room (8 × 4 m), and Large
(10 × 5 m). Standard is the default. Custom dimensions are clamped to the
supported 1 to 10 m range in 0.1 m increments; this is where legacy 1 × 1 m and
other non-2:1 experiments remain available.

The physical arena and the browser viewport are separate things. On desktop,
the simulator stage intentionally has a stable 2:1 aspect ratio. Every primary
preset has that physical ratio and fills the stage exactly. The browser never
invents a different metre size to fit a window.

## Level schema

Custom levels use schema version 2:

```json
{
  "schemaVersion": 2,
  "coordinateSpace": "meters",
    "arena": { "widthMeters": 6, "heightMeters": 3 },
  "robot": { "x": 0.5, "y": 2.5 },
  "goal": { "x": 7.5, "y": 2.5 },
  "obstacles": []
}
```

Robot, goal, obstacle, and moving-obstacle travel coordinates are metres.
Changing the arena does not scale those objects. The editor only normalizes
coordinates while mapping pointer positions to the fitted viewport.

Lessons 1 to 4 distribute physical obstacle primitives across the selected floor.
Lessons 5 to 7 use deterministic procedural seeds instead of stretching one
template. Office Floor generates rooms and a connecting hall. A narrow floor
that cannot hold two room rows uses a validated open-plan office, never the
alternating-wall course. Office Rush retains its seeded office families and
keeps mover envelopes inside open aisles and door gaps. Switchbacks owns the
static alternating-wall course. It reduces its wall count when the selected
arena and robot cannot clear several turns. Every generated passage stays
wider than the selected robot footprint. Custom levels preserve both physical
positions and sizes.

Legacy levels without a schema or arena are migrated as normalized coordinates
on the original 1 × 1 m floor, which preserves their numeric geometry. Legacy
replays without arena metadata are rendered on the current Standard floor.

## Training boundary

Arena changes start a new session and policy. Running statistics, best runs,
and learning curves are not compared across floor geometries. Replays record
the arena, coordinate-space version, and deterministic seed. The worker
acknowledges each environment transaction before training can resume, so a
fast click cannot start against an obsolete session.

Trainer and replay policy metadata also bind the policy to its arena,
scenario, exact built-in/custom layout fingerprint, robot, seed,
observation-normalization version, and reward-contract version. A policy
artifact can therefore reject a geometrically incompatible deployment instead
of silently treating a different floor as the same task.

The camera always fits the full floor with one pixels-per-metre scale. It may
letterbox when the floor and browser have different aspect ratios; it never
stretches one axis. Robot footprints, walls, continuous collision detection,
LiDAR, reward progress, and timeout budgets remain in physical units.
