# Lessons and challenges

## Lessons

`/learn` holds ten lessons. Each one teaches a single idea of reinforcement
learning, has one control and trains for a fixed number of steps on a fixed seed.

| # | Lesson | Idea |
| ---: | --- | --- |
| 1 | Trial and error | Observation, action, reward |
| 2 | How big a step | Learning rate |
| 3 | Try something new | Exploration |
| 4 | You get what you reward | Reward design |
| 5 | How far ahead | Discount factor |
| 6 | What the robot expects | Value function |
| 7 | Learning from old experience | PPO compared with DQN |
| 8 | One run lies | Seeds and variance |
| 9 | A floor it has never seen | Generalization |
| 10 | Your first challenge | All of the above |

The numbers behind each lesson are in `experiments/course/<lesson>/README.md`.

## Challenges

The lab at `/lab` has seven built-in floors and a level editor.

| # | Challenge | Task |
| ---: | --- | --- |
| 1 | Open mat | Reach the goal, no obstacles |
| 2 | Stone garden | Static obstacles |
| 3 | Moving forms | One moving obstacle |
| 4 | Crossing traffic | Several obstacles that move independently |
| 5 | Office Floor | Rooms, corridors, door gaps and desks |
| 6 | Office Rush | An office floor with moving people and carts |
| 7 | Switchbacks | Walls with gaps on alternating sides |

Challenges 2 to 4 keep their obstacle layout by default. Start, goal and heading
change every episode. **Randomize every episode** also changes the layout. This mode
is harder and has its own list of best runs and its own identity for exported policies.

Challenges 5 to 7 generate each floor from a seed. The structure stays the same,
the geometry, start, goal and heading change between episodes.

The level editor stores floors in the format described in
[Physical arena sizes](arena-sizes.md). Edited floors have no list of best runs.
