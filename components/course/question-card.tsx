import type { LessonChoice } from "../../lib/course/lesson";
import { PredictionCard } from "./prediction-card";
import styles from "./course.module.css";

type Props = {
  name: string;
  question: string;
  choices: readonly LessonChoice[];
  correct: string;
  feedback: string;
  answer: string | null;
  onAnswer: (answer: string) => void;
};

/** A recall or check question: the choice, then right or not quite with the explanation. */
export function QuestionCard({ name, question, choices, correct, feedback, answer, onAnswer }: Props) {
  return (
    <>
      <PredictionCard name={name} text={question} choices={choices} choice={answer} onChoose={onAnswer} />
      {answer && (
        <p className={answer === correct ? styles.right : styles.wrong} aria-live="polite">
          {answer === correct ? "Right. " : "Not quite. "}{feedback}
        </p>
      )}
    </>
  );
}
