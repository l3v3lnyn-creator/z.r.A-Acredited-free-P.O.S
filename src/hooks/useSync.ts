import { useSyncExternalStore } from "react";
import { getSyncSnapshot, subscribeSync, syncNow, type SyncSnapshot } from "../lib/sync/engine";

export function useSync(): SyncSnapshot & { syncNow: () => Promise<void> } {
  const snapshot = useSyncExternalStore(subscribeSync, getSyncSnapshot, getSyncSnapshot);
  return { ...snapshot, syncNow };
}

export function useOnline(): boolean {
  const { online } = useSync();
  return online;
}
