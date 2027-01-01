### Why four challenges have no medal

The search below ran on the same protocol, mostly on seeds 1337 and 17 first (a setting that loses there cannot win 4 of 5). Frozen-test success in %, defaults first.

| Challenge | Budget | Defaults | Settings tried (test %) | Verdict |
| --- | ---: | --- | --- | --- |
| Moving forms | 100,000 | 27, 56, 26, 41, 46 | γ 0.8: 25 · LR 0.001: 10, 27 · LR + γ 0.9: 34 · exploration 1: 28, 6 · LR + exploration 1: 0 · exploration 0.5: 21, 23 · γ 0.95: 38, 34 · frame stack 3: 33, 20 · frame stack 3 + LR: 16, 55 · frame stack 3 + γ 0.95: 42, 36 | No setting beats the defaults' spread (26–56 %) on 4 of 5 seeds. |
| Crossing traffic | 100,000 | 34, 25, 43, 42, 40 | γ 0.8: 29 · LR 0.001: 35, 39 · LR + γ 0.9: 34 · exploration 1: 38, 43 · LR + exploration 1: 37 · frame stack 3: 42, 37 · frame stack 3 + LR: 50, 47, 39, 44, 33 | The best candidate (frame stack 3 + LR) clears 44 % on 3 of 5 seeds; any lower gold the defaults also reach on 2 or more seeds. |
| Office Floor | 160,000 | 9, 0, 62 (1337, 17, 29) | LR 0.001: 40 · LR + exploration 1: 53, 48, 70 (1337, 17, 47) | The defaults reach 62 % on seed 29, above the candidate on 1337 and 17. |
| Office Rush | 160,000 | 10, 1 | LR 0.001: 7 · LR + exploration 1: 1 · frame stack 3 + LR + exploration 1: 0 | Nothing learns the rush within the budget. |

Switchbacks has no medal by design (vision §4): no robot learned it within 160,000 steps.

### Budgets and margins

- Open mat runs on 15,000 steps, not the lab's longer runs: at 40,000 and 20,000 steps the defaults already reach 86–100 % on most seeds (20,000: 41, 1, 99, 86, 100), so gold no longer separates.
- γ 0.8 raises training success but lowers the frozen test on Stone garden (64 % on 1337 and 17), Moving forms and Crossing traffic; only Open mat gains from it.
- Stone garden's gold line is 78 %, not 80 (until #109). Rounding differences between browsers move the tuned run between 71 and 86 %: with the last bit of about 10 % of the math results flipped, three patterns on five seeds, it reaches 80 % in 9 of 15 runs and 78 % in 12 of 15. The defaults barely move under the same noise (72 to 78 %) and reach 78 % on one seed of five. At 75 % they would win gold on three of five, which breaks the rule. Stone garden candidates that lost: γ 0.8 (64, 64), LR + γ 0.9 (62), LR + γ 0.95 (66, 70), exploration 1 (82, 77), LR + exploration 1 (74), DQN with ε 1 (60).
