"use client";
import { useSyncExternalStore } from "react";

function mediaHook(query: string) {
  function subscribe(cb: () => void) {
    const mq = window.matchMedia(query);
    mq.addEventListener("change", cb);
    return () => mq.removeEventListener("change", cb);
  }
  return function useMedia() {
    return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
  };
}

export const useIsDesktop = mediaHook("(min-width: 1024px)");
export const useBillGrid = mediaHook("(min-width: 768px)");
