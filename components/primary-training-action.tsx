import type { ReactNode, RefObject } from "react";

type PrimaryTrainingActionProps = {
  buttonClassName: string;
  buttonDetail: string;
  buttonLabel: string;
  buttonRef: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
  disabled: boolean;
  icon: string;
  onClick: () => void;
};

export function PrimaryTrainingAction({
  buttonClassName,
  buttonDetail,
  buttonLabel,
  buttonRef,
  children,
  disabled,
  icon,
  onClick,
}: PrimaryTrainingActionProps) {
  return (
    <section className="primary-training-action" id="training-controls" aria-label="Training controls">
      <button ref={buttonRef} className={buttonClassName} type="button" onClick={onClick} disabled={disabled}>
        <span className="train-icon">{icon}</span>
        <span><strong>{buttonLabel}</strong><small>{buttonDetail}</small></span>
      </button>
      <div className="primary-training-feedback" aria-live="polite">{children}</div>
    </section>
  );
}
