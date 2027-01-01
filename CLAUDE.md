# Train a Robot

@AGENTS.md

## Commands

- `npm ci` once per checkout or worktree (Node >= 22.13).
- `npm test` is the full suite: Node smokes, two `vinext build` runs and the Chromium smokes. It takes about 12 minutes.
- While iterating, run only the smokes your change touches: `node --experimental-strip-types scripts/<name>-smoke.ts` (the list is `scripts/run-tests.mjs`). Run the full suite once before the PR.
- `npm run lint` and `npm run typecheck` must be clean.
- The Chromium smokes look for `CHROMIUM_BIN`, then `/usr/bin/chromium-browser`, `/usr/bin/chromium`, `/usr/bin/google-chrome`.
- `npm run test:layout` is not part of `npm test` (see Lessons learned in AGENTS.md).

## Workflow

- There is no `dev` branch. PRs go into `main`.
- CI runs lint, types, build and `npm run test:fast` on every PR, the full suite only for Dependabot. Local `npm test`, lint and a local review of the diff are the gate.
- The built smokes pick their own free ports.
- Publishing happens only in `tnfru/trainarobot` (`.github/workflows/pages.yml`); anywhere else that workflow does nothing.
