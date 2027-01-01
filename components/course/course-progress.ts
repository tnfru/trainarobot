import { createCourseProgressStore } from "../../lib/course/progress";

/** The course pages' store. With blocked storage, progress lasts for the page (course links load full pages). */
export const courseProgress = createCourseProgressStore(() => window.localStorage);

export { DEFAULT_ROBOT_NAME } from "../../lib/course/progress";
