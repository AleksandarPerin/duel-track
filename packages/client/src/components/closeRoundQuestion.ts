// What closing the round does, for the confirmation. Elimination rounds never
// write standings (only Swiss rounds do), so it must not promise any there.
export function closeRoundQuestion(roundNumber: number, phase: string, startsTopCut: boolean): string {
  if (phase === 'elimination') {
    return `Close Round ${roundNumber}? Its results become final and the winners advance to the next bracket round — or, after the final, the tournament ends. This can't be undone.`;
  }
  if (startsTopCut) {
    return `Close Round ${roundNumber}? Standings are calculated and the top cut starts. All Swiss results become final, so check them first. This can't be undone.`;
  }
  return `Close Round ${roundNumber}? Standings are calculated, and the next round is paired — or, after the last round, the tournament ends. This can't be undone. You can still correct a result later, with a reason, but rounds already paired won't change.`;
}
