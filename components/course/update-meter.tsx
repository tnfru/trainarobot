import { UPDATE_SIZE_LABELS, UPDATE_SIZE_LARGE, UPDATE_SIZE_SMALL, updateSizePosition, updateSizeZone } from "../../lib/course/update-meter";
import styles from "./course.module.css";

type Marker = { label: string; approximateKl: number; live?: boolean };

/** "Change per update": PPO's approximate KL per update on a log scale, one marker per run. */
export function UpdateMeter({ markers }: { markers: readonly Marker[] }) {
  const latest = markers.at(-1);
  const small = updateSizePosition(UPDATE_SIZE_SMALL) * 100;
  const large = updateSizePosition(UPDATE_SIZE_LARGE) * 100;
  const zones = { small: [0, small], steady: [small, large], large: [large, 100] } as const;
  // A marker near a limit stays whole inside its zone: on the line it would contradict the verdict.
  const markerLeft = (approximateKl: number) => {
    const [from, to] = zones[updateSizeZone(approximateKl)];
    return `clamp(${from}% + 13px, ${updateSizePosition(approximateKl) * 100}%, ${to}% - 13px)`;
  };
  return (
    <div className={styles.meter} role="group" aria-label="Change per update">
      <div className={styles.meterHead}>
        <span>Change per update</span>
        <strong>{latest ? UPDATE_SIZE_LABELS[updateSizeZone(latest.approximateKl)] : "-"}</strong>
      </div>
      <div className={styles.meterTrack}>
        <span className={styles.meterSmall} style={{ width: `${small}%` }} />
        <span className={styles.meterLarge} style={{ left: `${large}%` }} />
        {markers.map((marker) => (
          <span
            key={marker.label}
            className={marker.live ? `${styles.meterMarker} ${styles.meterLive}` : styles.meterMarker}
            style={{ left: markerLeft(marker.approximateKl) }}
            title={`${marker.label}: ${marker.approximateKl.toFixed(4)}`}
          >
            {marker.label.replace("Run ", "")}
          </span>
        ))}
      </div>
      {/* Each name sits under its own zone, so the marker and the verdict agree at a glance. */}
      <div className={styles.meterScale} style={{ gridTemplateColumns: `${small}fr ${large - small}fr ${100 - large}fr` }}>
        <span>{UPDATE_SIZE_LABELS.small}</span><span>{UPDATE_SIZE_LABELS.steady}</span><span>{UPDATE_SIZE_LABELS.large}</span>
      </div>
    </div>
  );
}
