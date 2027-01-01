import { readFileSync } from "node:fs";

// The lab page composes the trainer session and the workspace from these modules (#26, #29).
// Source contracts read them as one text; the workspace comes first, in render order.
const LAB_PAGE_MODULES = [
  "../app/lab/page.tsx",
  "../components/lab-workspace.tsx",
  "../components/training-workspace.tsx",
  "../components/workspace-train-panel.tsx",
  "../components/workspace-build-panel.tsx",
  "../components/workspace-tune-panel.tsx",
  "../components/legal-links.tsx",
  "../components/best-run-dialog.tsx",
  "../components/reward-chart-dialog.tsx",
  "../components/primary-training-action.tsx",
  "../components/running-mean-curve.tsx",
  "../components/modal-dialog.tsx",
  "../components/use-best-run-share.ts",
  "../components/share-link.ts",
  "../components/use-stacked-workspace.ts",
  "../components/use-trainer-session.ts",
  "../components/challenge-levels.ts",
  "../lib/empty-trainer-stats.ts",
];

export const labPageSource = LAB_PAGE_MODULES
  .map((path) => readFileSync(new URL(path, import.meta.url), "utf8"))
  .join("\n");
