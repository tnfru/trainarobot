"use client";

import type { HTMLAttributes, ReactNode } from "react";
import type { ArenaDimensions } from "../lib/types";
import { ArenaViewport } from "./arena-viewport";
import styles from "./stage-layout.module.css";

const join = (...names: Array<string | false | undefined>) => names.filter(Boolean).join(" ");

/** The page under the header: one full-viewport stage the arena fills; `rail` keeps a panel clear of the floor, on the right unless "left". */
export function StageLayout({ rail = false, className, ...rest }: HTMLAttributes<HTMLElement> & { rail?: boolean | "left" }) {
  return <section className={join(styles.frame, rail && styles.withRail, rail === "left" && styles.railLeft, className)} {...rest} />;
}

type ArenaStageProps = HTMLAttributes<HTMLDivElement> & {
  arena: ArenaDimensions;
  /** What draws on the floor: the canvas and the overlays that share its metres. */
  floor: ReactNode;
};

/** The arena host: the floor fits inside its padding, the hall around it continues the floor's grid. */
export function ArenaStage({ arena, floor, className, children, ...rest }: ArenaStageProps) {
  return (
    <div className={join(styles.stage, className)} {...rest}>
      <ArenaViewport arena={arena}>{floor}</ArenaViewport>
      {children}
    </div>
  );
}

/** The full-height panel of a `StageLayout` with `rail`. */
export const stageRail = styles.rail;
