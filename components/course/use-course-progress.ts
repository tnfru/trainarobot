import { useEffect, useState } from "react";
import type { CourseProgress } from "../../lib/course/progress";
import { courseProgress } from "./course-progress";

/**
 * The stored course progress, read after hydration so server and first client markup match;
 * null until then. Reading never writes. `setProgress` takes the store's answer after a write.
 */
export function useCourseProgress() {
  const [progress, setProgress] = useState<CourseProgress | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setProgress(courseProgress.read());
  }, []);
  return [progress, setProgress] as const;
}
