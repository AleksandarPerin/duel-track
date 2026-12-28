import { useEffect, useState } from 'react';
import type { Pairing, ResultInput } from '@dueltrack/shared';
import { discardQueuedForPairing, notifyQueueUpdated, QueuedStatusEntry } from '../offline/syncQueue';
import { sameScore } from '../components/scoreOptions';

export function without<V>(map: Map<string, V>, key: string): Map<string, V> {
  if (!map.has(key)) return map;
  return new Map([...map].filter(([k]) => k !== key));
}

// Scores entered on this device for matches that turned out to have a result
// already, so that the row can show both. From the live form they are kept
// here; from the offline queue, in the queue's own record, which survives a
// reload.
export function useConflicts(
  tournamentId: string | undefined,
  pairings: Pairing[] | undefined,
  queuedStatus: Map<string, QueuedStatusEntry>,
) {
  const [attempts, setAttempts] = useState<Map<string, ResultInput>>(new Map());

  function entered(pairingId: string): ResultInput | undefined {
    const queued = queuedStatus.get(pairingId);
    return attempts.get(pairingId) ?? (queued?.status === 'conflict' && !queued.otherUser ? queued.entered : undefined);
  }

  // Forgets the score entered here: it was the recorded one, or the recorded
  // one has been corrected or confirmed since.
  function settle(pairingId: string) {
    setAttempts((prev) => without(prev, pairingId));
    if (queuedStatus.get(pairingId)?.status !== 'conflict' || !tournamentId) return;
    void discardQueuedForPairing(tournamentId, pairingId).then(notifyQueueUpdated, () => {});
  }

  // The same score is no conflict; usually it was this device's own earlier
  // submission, whose reply was lost. Forgotten at once: kept, it would look
  // like a conflict after the organizer corrects the match.
  useEffect(() => {
    for (const p of pairings ?? []) {
      const mine = entered(p.id);
      if (mine && p.result && sameScore(mine, p.result)) settle(p.id);
    }
  }, [pairings, attempts, queuedStatus]);

  return {
    entered,
    settle,
    add: (pairingId: string, score: ResultInput) => setAttempts((prev) => new Map(prev).set(pairingId, score)),
  };
}
