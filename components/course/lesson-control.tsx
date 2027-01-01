import { changedPanelValue, type LessonControl, type LessonControlValue, type LessonSettings, type SingleLessonControl } from "../../lib/course/lesson";
import styles from "./course.module.css";

type Props = {
  control: LessonControl;
  value: LessonControlValue;
  /** Cards: the one value the next run trains with; the other cards stay visible. */
  required: LessonControlValue | null;
  onChange: (value: LessonControlValue) => void;
};

/** The lesson's control: a slider over readable stops, cards (reward, algorithm, seed), or Lesson 10's panel of them all. */
export function LessonControlInput({ control, value, required, onChange }: Props) {
  if (control.kind !== "panel") return <SingleControl control={control} value={value} required={required} onChange={onChange} testId="control-value" />;
  const settings = value as LessonSettings;
  return (
    <fieldset className={styles.panel}>
      <legend>{control.label}</legend>
      {control.controls.map((entry) => (
        <SingleControl
          key={entry.parameter}
          control={entry}
          value={settings[entry.parameter] ?? (control.suggested[entry.parameter] as LessonControlValue)}
          required={null}
          onChange={(next) => onChange(changedPanelValue(settings, entry.parameter, next))}
          testId={`control-value-${entry.parameter}`}
        />
      ))}
    </fieldset>
  );
}

type SingleProps = Omit<Props, "control"> & { control: SingleLessonControl; testId: string };

function SingleControl({ control, value, required, onChange, testId }: SingleProps) {
  if (control.kind === "cards") {
    return (
      <fieldset className={styles.choices}>
        <legend>{control.label}</legend>
        {control.cards.map((card) => (
          <label key={String(card.value)} className={value === card.value ? `${styles.choice} ${styles.chosen}` : styles.choice}>
            <input
              type="radio"
              name={`lesson-${control.parameter}`}
              value={String(card.value)}
              checked={value === card.value}
              disabled={required !== null && card.value !== required}
              onChange={() => onChange(card.value)}
            />
            <span className={styles.cardText}><strong>{card.label}</strong>{card.detail && <small>{card.detail}</small>}</span>
          </label>
        ))}
      </fieldset>
    );
  }
  const index = Math.max(0, control.stops.indexOf(Number(value)));
  return (
    <label className={styles.slider}>
      <span>{control.label}: <strong data-testid={testId}>{String(value)}</strong></span>
      <input
        type="range"
        min={0}
        max={control.stops.length - 1}
        step={1}
        value={index}
        aria-valuetext={String(value)}
        onChange={(event) => onChange(control.stops[Number(event.target.value)])}
      />
      <span className={styles.sliderScale}><span>{control.stops[0]}</span><span>{control.stops.at(-1)}</span></span>
    </label>
  );
}
