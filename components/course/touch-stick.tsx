"use client";

import { useRef, useState, type PointerEvent } from "react";
import { IDLE_INPUT, stickToInput, type DriveInput } from "../../lib/course/drive";
import styles from "./course.module.css";

/**
 * The on-screen stick: up drives ahead, sideways turns. It takes a finger, a pen or a mouse,
 * so nobody needs a keyboard to drive. `touch-action: none` keeps the page from scrolling
 * while a finger is on it.
 */
export function TouchStick({ onChange }: { onChange: (input: DriveInput) => void }) {
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const pointerRef = useRef<number | null>(null);

  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (pointerRef.current !== event.pointerId) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const radius = bounds.width / 2;
    const input = stickToInput((event.clientX - bounds.left - radius) / radius, (event.clientY - bounds.top - radius) / radius);
    setKnob({ x: input.turn, y: -input.forward });
    onChange(input);
  };
  const release = (event: PointerEvent<HTMLDivElement>) => {
    if (pointerRef.current !== event.pointerId) return;
    pointerRef.current = null;
    setKnob({ x: 0, y: 0 });
    onChange(IDLE_INPUT);
  };

  return (
    <div
      className={styles.stick}
      data-testid="touch-stick"
      role="application"
      aria-label="Drive stick: up drives ahead, left and right turn"
      onPointerDown={(event) => {
        // The first finger owns the stick until it lifts; a second one changes nothing. Only
        // the main mouse button drives: a right click's release goes to the context menu.
        if (pointerRef.current !== null || event.button !== 0) return;
        pointerRef.current = event.pointerId;
        event.currentTarget.setPointerCapture(event.pointerId);
        move(event);
      }}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
    >
      <span className={styles.stickKnob} style={{ transform: `translate(${knob.x * 50}%, ${knob.y * 50}%)` }} aria-hidden="true" />
    </div>
  );
}
