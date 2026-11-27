/**
 * The active store id, available to non-React modules (repositories, sync).
 * App keeps this in sync with the authenticated profile.
 */
let current: string | null = null;

export function setActiveStoreId(storeId: string | null): void {
  current = storeId;
}

export function getActiveStoreId(): string | null {
  return current;
}
