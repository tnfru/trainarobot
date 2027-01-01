"use client";

import { ROBOT_NAME_MAX_LENGTH } from "../../lib/course/progress";
import styles from "./course.module.css";

type Props = { prompt: string; value: string; placeholder: string; onChange: (value: string) => void };

/** Lesson 1 asks for the robot's name once; the copy uses it from then on. */
export function NameCard({ prompt, value, placeholder, onChange }: Props) {
  return (
    <label className={styles.nameField}>
      <span>{prompt}</span>
      <input type="text" value={value} placeholder={placeholder} maxLength={ROBOT_NAME_MAX_LENGTH} autoComplete="off" spellCheck={false} aria-describedby="robot-name-note" onChange={(event) => onChange(event.target.value)} />
      <small id="robot-name-note" className={styles.nameNote}>Stays in this browser. It shows up in the lessons and in what you share.</small>
    </label>
  );
}
