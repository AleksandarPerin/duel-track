import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { onAllSaved } from '../savingWork';
import { createVersionSwitch } from '../versionSwitch';

// After an update, a phone first shows the version it has saved while it
// fetches the new one. This moves the page over as soon as that is ready and
// nothing would be lost (see createVersionSwitch).
export function FreshVersion() {
  const { pathname } = useLocation();
  const [version] = useState(() => createVersionSwitch(() => window.location.reload()));

  useEffect(() => version.newPage(), [version, pathname]);

  useEffect(() => {
    const worker = navigator.serviceWorker;
    // No controller: a first visit, which already has the newest version.
    if (!worker?.controller) return;
    // A browser looks for updates when a page is opened; the installed app
    // may stay open for days.
    const lookForUpdate = () => {
      if (document.visibilityState === 'visible') {
        void worker.getRegistration().then((r) => r?.update()).catch(() => {});
      }
    };
    const stopListening = onAllSaved(version.saved);
    window.addEventListener('input', version.touch, true);
    window.addEventListener('click', version.touch, true);
    document.addEventListener('visibilitychange', lookForUpdate);
    worker.addEventListener('controllerchange', version.newVersion);
    return () => {
      stopListening();
      window.removeEventListener('input', version.touch, true);
      window.removeEventListener('click', version.touch, true);
      document.removeEventListener('visibilitychange', lookForUpdate);
      worker.removeEventListener('controllerchange', version.newVersion);
    };
  }, [version]);

  return null;
}
