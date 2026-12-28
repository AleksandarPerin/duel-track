import { z } from 'zod';
import { isStorable, nameField } from '../validation';

const TOURNAMENT_FORMATS = [
  'standard', 'pioneer', 'modern', 'legacy', 'vintage', 'draft', 'sealed',
] as const;

const REL_LEVELS = ['regular', 'competitive', 'professional'] as const;

const TotalRounds = z.number().int().min(3).max(10);
const TopCut = z.union([z.literal(0), z.literal(2), z.literal(4), z.literal(8)]);

export const CreateTournamentSchema = z.object({
  name: nameField(200),
  format: z.enum(TOURNAMENT_FORMATS),
  rel_level: z.enum(REL_LEVELS).default('regular'),
  // "" (or whitespace) means "no venue" — stored as NULL, never as "", so the
  // UI's truthiness checks and updateTournament's change detection agree.
  venue: z.string().trim().max(200).refine(isStorable).transform((v) => (v === '' ? undefined : v)).optional(),
  scheduled_at: z.string().datetime({ offset: true }).optional(),
  total_rounds: TotalRounds,
  top_cut: TopCut.default(8),
}).strict();

export const UpdateTournamentSchema = z.object({
  name: nameField(200).optional(),
  venue: z.string().trim().max(200).refine(isStorable).transform((v) => (v === '' ? null : v)).optional().nullable(),
  scheduled_at: z.string().datetime({ offset: true }).optional().nullable(),
  // Only before the start (EDITABLE_STATUSES): the TO adjusts them once the
  // real player count is known (PRD TRN-02, TRN-10).
  total_rounds: TotalRounds.optional(),
  top_cut: TopCut.optional(),
}).strict().refine(
  (obj) => Object.keys(obj).length > 0,
  { message: 'At least one field must be provided' },
);

export const AddPlayerSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('user'),
    user_id: z.string().uuid(),
  }),
  z.object({
    type: z.literal('guest'),
    guest_name: nameField(100).transform((s) => s.normalize('NFC')),
    guest_email: z.string().email().max(255).toLowerCase().optional(),
  }),
]);

export const ReorderSeedsSchema = z.object({
  seeds: z
    .array(
      z.object({
        player_id: z.string().uuid(),
        sort_seed: z.number().int().min(1).max(2_147_483_647), // Postgres INT
      }),
    )
    .min(1)
    .max(512),
});

// dropper_won_game: needed when the player's match this round is unfinished.
// MTR 2.5: a conceding player who won a game is reported 2-1, else 2-0.
export const DropPlayerSchema = z.object({
  dropper_won_game: z.boolean().optional(),
}).strict();

export const UUIDParamSchema = z.string().uuid();

export type CreateTournamentInput = z.infer<typeof CreateTournamentSchema>;
export type UpdateTournamentInput = z.infer<typeof UpdateTournamentSchema>;
export type AddPlayerInput = z.infer<typeof AddPlayerSchema>;
export type ReorderSeedsInput = z.infer<typeof ReorderSeedsSchema>;
export type DropPlayerInput = z.infer<typeof DropPlayerSchema>;
