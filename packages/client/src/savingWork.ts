// Work that must not be cut short by a reload: something being sent to the
// server, or put in the offline queue because sending failed.
let running = 0;
const listeners = new Set<() => void>();

export async function whileSaving<T>(work: () => Promise<T>): Promise<T> {
  running += 1;
  try {
    return await work();
  } finally {
    running -= 1;
    if (running === 0) listeners.forEach((listener) => listener());
  }
}

export const isSaving = () => running > 0;

export function onAllSaved(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
