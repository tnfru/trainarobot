import type { LessonId } from "../lib/types";

export const levels: { id: LessonId; name: string; detail: string }[] = [
  { id: 1, name: "Open mat", detail: "Learn the goal" },
  { id: 2, name: "Stone garden", detail: "Avoid static blocks" },
  { id: 3, name: "Moving forms", detail: "React to motion" },
  { id: 4, name: "Crossing traffic", detail: "Multiple moving forms" },
  { id: 5, name: "Office Floor", detail: "Navigate rooms and corridors" },
  { id: 6, name: "Office Rush", detail: "Share doorways with moving traffic" },
  { id: 7, name: "Switchbacks", detail: "Thread alternating wall gaps" },
];
