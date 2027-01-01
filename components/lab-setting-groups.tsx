import type { ReactNode } from "react";
import type { SettingGroups, SettingLesson } from "../lib/course/lab-unlocks";
import { PageLink } from "./course/page-link";

/** "Learn this in Lesson {n}": the soft lock's hint; the setting itself stays usable. */
export function SettingLessonHint({ lesson }: { lesson: SettingLesson | null }) {
  if (!lesson) return null;
  return <PageLink className="setting-lesson-hint" href={`/learn/${lesson.slug}/`}>Learn this in Lesson {lesson.number}</PageLink>;
}

type Props<T> = { groups: SettingGroups<T>; render: (definition: T, lesson: SettingLesson | null) => ReactNode };

/** The lab's settings in the soft lock's order (vision §10): the ones met in lessons first, then all settings. */
export function LabSettingGroups<T>({ groups, render }: Props<T>) {
  return (
    <>
      {groups.learned.length > 0 && (
        <section className="lab-setting-group" aria-labelledby="lab-settings-learned" data-testid="settings-learned">
          <h3 id="lab-settings-learned" className="control-label">FROM YOUR LESSONS</h3>
          <div className="basic-parameter-list">{groups.learned.map((definition) => render(definition, null))}</div>
        </section>
      )}
      <section className="lab-setting-group" aria-labelledby="lab-settings-all" data-testid="settings-all">
        <h3 id="lab-settings-all" className="control-label">ALL SETTINGS</h3>
        <div className="basic-parameter-list">{groups.rest.map(({ definition, lesson }) => render(definition, lesson))}</div>
      </section>
    </>
  );
}
