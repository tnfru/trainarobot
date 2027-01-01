/**
 * The canvas target uses a pulsing outer ring plus a two-pixel stroke. At the
 * smallest supported 320 px viewport for a 10 m floor that footprint reaches
 * just under 0.1 m from its centre. Goal placement keeps an additional
 * three-percent wall inset. The extra breathing room scales with the arena so
 * the target remains visible when a large floor is fitted into that viewport.
 */
export const GOAL_PHYSICAL_RADIUS_METERS = 0.052;
export const GOAL_VISIBLE_CLEARANCE_METERS = 0.1;
export const GOAL_WALL_INSET_RATIO = 0.03;
export const GOAL_WALL_BREATHING_ROOM_MIN_METERS = 0.03;
export const GOAL_WALL_BREATHING_ROOM_RATIO = 0.025;

export function goalWallInsetMeters(arena: { widthMeters: number; heightMeters: number }) {
  return Math.min(arena.widthMeters, arena.heightMeters) * GOAL_WALL_INSET_RATIO;
}

export function goalWallBreathingRoomMeters(arena: { widthMeters: number; heightMeters: number }) {
  return Math.max(
    GOAL_WALL_BREATHING_ROOM_MIN_METERS,
    Math.max(arena.widthMeters, arena.heightMeters) * GOAL_WALL_BREATHING_ROOM_RATIO,
  );
}

/** Physical goal-centre margin for every viewport, derived only from arena dimensions. */
export function goalVisibleMarginMeters(arena: { widthMeters: number; heightMeters: number }) {
  return GOAL_VISIBLE_CLEARANCE_METERS + goalWallBreathingRoomMeters(arena) + goalWallInsetMeters(arena);
}
