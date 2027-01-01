import styles from "./course.module.css";

type Props = { mean: readonly number[]; sigma: readonly number[] };

const WIDTH = 160;
const HEIGHT = 96;
/** The widest turn the cone draws, at a saturated turn command. */
const MAX_TURN_DEGREES = 75;

/** The environment squashes each command through tanh; a turn command's direction on screen, 0 = straight ahead. */
const turnAngle = (turn: number) => Math.tanh(turn) * MAX_TURN_DEGREES * Math.PI / 180;

/**
 * PPO's view of one step: it draws its move from a Gaussian, so it has no single choice. The
 * cone spans the turn ± σ around the mean turn (positive turns left), its length the mean speed.
 */
export function ActionCone({ mean, sigma }: Props) {
  const [speed, turn] = mean;
  const [, turnSigma] = sigma;
  const originX = WIDTH / 2;
  const originY = HEIGHT - 8;
  const length = 24 + 60 * Math.max(0, Math.tanh(speed));
  const end = (angle: number) => ({ x: originX - Math.sin(angle) * length, y: originY - Math.cos(angle) * length });
  const tip = (angle: number) => `${end(angle).x.toFixed(1)},${end(angle).y.toFixed(1)}`;
  const center = end(turnAngle(turn));
  const left = turnAngle(turn + turnSigma);
  const right = turnAngle(turn - turnSigma);
  const steps = 12;
  const arc = Array.from({ length: steps + 1 }, (_, index) => tip(right + (left - right) * index / steps)).join(" ");
  const direction = Math.abs(Math.tanh(turn)) < 0.15 ? "straight" : turn > 0 ? "left" : "right";
  return (
    <figure className={styles.actionCone} data-testid="action-cone">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={`PPO's move: mostly ${direction}, spread σ ${turnSigma.toFixed(2)}`}>
        <polygon points={`${originX},${originY} ${arc}`} />
        <line x1={originX} y1={originY} x2={center.x} y2={center.y} />
        <circle cx={originX} cy={originY} r={5} />
      </svg>
      <figcaption className={styles.actionNote}>Mostly {direction} · spread σ {turnSigma.toFixed(2)}: each step draws its move from this cone</figcaption>
    </figure>
  );
}
