import { z } from 'zod';

// Shared rules for input at the API boundary.

// NUL and unpaired surrogates: legal in JSON, but Postgres refuses NUL in
// text and both in jsonb (the audit entry), which would turn a bad request
// into a 500.
const UNSTORABLE = /[\0\p{Surrogate}]/u;
export const isStorable = (s: string): boolean => !UNSTORABLE.test(s);

// A character that shows on screen: not a control or formatting character,
// space, lone combining mark, or a letter or symbol that is drawn blank
// (Hangul fillers, the empty braille cell).
const VISIBLE = /[^\p{Cc}\p{Cf}\p{Cs}\p{Z}\p{M}\p{Default_Ignorable_Code_Point}\u2800]/u;
export const isUsableName = (s: string): boolean => isStorable(s) && VISIBLE.test(s);

export const nameField = (max: number) =>
  z.string().trim().min(1).max(max).refine(isUsableName, 'Must contain visible text');

const MAX_INT = 2_147_483_647; // Postgres INT

// A round number from a URL; null for anything no round can have.
export function parseRoundNumber(v: string): number | null {
  if (!/^\d+$/.test(v)) return null;
  const n = Number(v);
  return n >= 1 && n <= MAX_INT ? n : null;
}
