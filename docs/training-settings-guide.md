# Training settings guide

## UX decision

The Tune panel already holds the controls needed to run an experiment. A
permanent glossary would push the training action and settings farther down the
panel. `EXPLAIN TRAINING SETTINGS` therefore opens a modal guide. The simulator keeps
its size. The guide scrolls internally on short screens.

The modal opens on its close control, traps keyboard focus, closes with Escape
or its backdrop, and restores focus to its trigger. Opening and closing it does
not change a training configuration.

## Content source

`trainingParameterDefinitions()` is the source for control label, range,
default, visible algorithms, short control help, and `learning` copy. Adding a
new visible control requires its concise explanation there. The guide receives
the current definitions, so PPO and DQN do not display each other's
algorithm-specific controls.

`algorithmLearningOverview()` documents fixed trainer behavior that is useful
for interpreting the algorithm choice. It intentionally distinguishes PPO
advantage standardization from reward normalization, and gradient clipping from
reward scaling.
