import type { LessonChoice } from "../../lib/course/lesson";
import styles from "./course.module.css";

type Props = {
  text: string;
  choices: readonly LessonChoice[];
  choice: string | null;
  onChoose: (choice: string) => void;
  name: string;
  /** A predict step's frame (`predictionFrame`); recall and check questions are answered on the spot and have none. */
  frame?: { readonly heading: string; readonly line: string };
};

/** The prediction before a run. The run's button stays disabled until a choice is made. */
export function PredictionCard({ text, choices, choice, onChoose, name, frame }: Props) {
  const fieldset = (
    <fieldset className={styles.choices}>
      <legend>{text}</legend>
      {choices.map((option) => (
        <label key={option.id} className={choice === option.id ? `${styles.choice} ${styles.chosen}` : styles.choice}>
          <input type="radio" name={name} value={option.id} checked={choice === option.id} onChange={() => onChoose(option.id)} />
          <span>{option.label}</span>
        </label>
      ))}
    </fieldset>
  );
  if (!frame) return fieldset;
  return (
    <>
      <div className={styles.predictFrame}>
        <h2>{frame.heading}</h2>
        <p>{frame.line}</p>
      </div>
      {fieldset}
    </>
  );
}
