import { useLayoutEffect, type RefObject } from "react";

/**
 * Keeps the lab's floor clear of the HUD floating over the stage: the arena's `--hud-top` and
 * `--hud-bottom` follow the heading and status above it and the legend and metrics below it,
 * at whatever height this width, the first visit or the first episode gives them.
 */
export function useHudInsets(columnRef: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const column = columnRef.current;
    const arena = column?.querySelector<HTMLElement>(":scope > .arena");
    if (!column || !arena) return;
    const measure = () => {
      const box = column.getBoundingClientRect();
      let top = 0;
      let bottom = 0;
      let below = false;
      for (const child of column.children) {
        if (child === arena) { below = true; continue; }
        const rect = child.getBoundingClientRect();
        if (rect.height === 0) continue;
        if (below) bottom = Math.max(bottom, box.bottom - rect.top);
        else top = Math.max(top, rect.bottom - box.top);
      }
      arena.style.setProperty("--hud-top", `${top}px`);
      arena.style.setProperty("--hud-bottom", `${bottom}px`);
    };
    const sizes = new ResizeObserver(measure);
    const observe = () => {
      sizes.disconnect();
      sizes.observe(column);
      for (const child of column.children) if (child !== arena) sizes.observe(child);
    };
    observe();
    measure();
    // The metric strip and the replay status appear with the first episode.
    const children = new MutationObserver(() => { observe(); measure(); });
    children.observe(column, { childList: true });
    return () => { sizes.disconnect(); children.disconnect(); };
  }, [columnRef]);
}
