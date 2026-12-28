import { isSaving } from './savingWork';

// Decides when a page may reload into a new version of the app: at once if
// nothing was typed or tapped on it, otherwise on the next page; never while
// something is still being saved.
export function createVersionSwitch(reload: () => void) {
  let outdated = false;
  let touched = false;
  const tryReload = () => {
    if (outdated && !touched && !isSaving()) reload();
  };
  return {
    touch() {
      touched = true;
    },
    newPage() {
      touched = false;
      tryReload();
    },
    newVersion() {
      outdated = true;
      tryReload();
    },
    saved: tryReload,
  };
}
