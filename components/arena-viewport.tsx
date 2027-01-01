"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { fitArenaViewport, gridStepMeters } from "../lib/arena";
import type { ArenaDimensions } from "../lib/types";

type Props = {
  arena: ArenaDimensions;
  children: ReactNode;
};

/**
 * Fits a physical floor inside its host with exactly one pixels-per-metre scale.
 * The host's padding is the room overlays keep for themselves: the floor fits the
 * padded area, and the host learns where the floor sits (`--floor-*`, `--grid-step`)
 * so its own background can carry the floor's grid on beyond the walls.
 */
export function ArenaViewport({ arena, children }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    const host = element?.parentElement;
    if (!element || !host) return;
    const fit = () => {
      const style = getComputedStyle(host);
      const left = parseFloat(style.paddingLeft) || 0;
      const top = parseFloat(style.paddingTop) || 0;
      const width = host.clientWidth - left - (parseFloat(style.paddingRight) || 0);
      const height = host.clientHeight - top - (parseFloat(style.paddingBottom) || 0);
      const viewport = fitArenaViewport(width, height, arena);
      const floorLeft = left + viewport.left;
      const floorTop = top + viewport.top;
      element.style.left = `${floorLeft}px`;
      element.style.top = `${floorTop}px`;
      element.style.width = `${viewport.width}px`;
      element.style.height = `${viewport.height}px`;
      host.style.setProperty("--floor-left", `${floorLeft}px`);
      host.style.setProperty("--floor-top", `${floorTop}px`);
      host.style.setProperty("--floor-width", `${viewport.width}px`);
      host.style.setProperty("--floor-height", `${viewport.height}px`);
      host.style.setProperty("--grid-step", `${gridStepMeters(viewport.pixelsPerMeter) * viewport.pixelsPerMeter}px`);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(host);
    return () => observer.disconnect();
  }, [arena]);

  return <div ref={ref} className="arena-viewport">{children}</div>;
}
