import { useCallback, useEffect, useRef, useSyncExternalStore, type RefObject } from "react";

const STACKED_WORKSPACE_QUERY = "(max-width: 900px)";

function stackedWorkspaceSnapshot() {
  return window.matchMedia(STACKED_WORKSPACE_QUERY).matches;
}

function desktopWorkspaceSnapshot() {
  return false;
}

export function useStackedWorkspace(buttonRef: RefObject<HTMLButtonElement | null>) {
  const buttonHadFocus = useRef(false);
  useEffect(() => {
    const handleFocusIn = (event: FocusEvent) => {
      if (event.target === buttonRef.current) buttonHadFocus.current = true;
      else if (event.target !== document.body && event.target !== document.documentElement) buttonHadFocus.current = false;
    };
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !buttonRef.current?.contains(event.target)) buttonHadFocus.current = false;
    };
    document.addEventListener("focusin", handleFocusIn);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("focusin", handleFocusIn);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [buttonRef]);

  const subscribe = useCallback((onStoreChange: () => void) => {
    const media = window.matchMedia(STACKED_WORKSPACE_QUERY);
    const handleChange = () => {
      onStoreChange();
    };
    media.addEventListener("change", handleChange);
    return () => media.removeEventListener("change", handleChange);
  }, []);
  const stacked = useSyncExternalStore(subscribe, stackedWorkspaceSnapshot, desktopWorkspaceSnapshot);
  const restoreFocus = useCallback(() => {
    if (buttonHadFocus.current) buttonRef.current?.focus();
  }, [buttonRef]);

  useEffect(() => {
    restoreFocus();
  }, [restoreFocus, stacked]);

  return { restoreFocus, stacked };
}
