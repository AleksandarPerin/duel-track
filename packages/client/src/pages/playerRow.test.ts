import { describe, it, expect } from 'vitest';
import { playerRow } from './playerRow';

// What a row of the player list offers. Before the start the TO can remove
// players; after it they can drop active ones, one at a time (the open drop
// panel replaces that player's Drop button and disables the others).
describe('playerRow', () => {
  const active = { id: 'a', status: 'active' as const, display_name: 'Ana' };
  const dropped = { id: 'd', status: 'dropped' as const, display_name: 'Ana' };

  it('before the start, the organizer gets Remove and no Drop', () => {
    expect(playerRow(active, { editable: true, dropAllowed: false, dropping: null, organizer: false, over: false })).toEqual({
      droppedLabel: false, drop: 'hidden', remove: true, panel: false, deleteName: false,
    });
  });

  it('after the start, an active player has an enabled Drop and no Remove', () => {
    expect(playerRow(active, { editable: false, dropAllowed: true, dropping: null, organizer: false, over: false })).toEqual({
      droppedLabel: false, drop: 'enabled', remove: false, panel: false, deleteName: false,
    });
  });

  it('while one player’s drop panel is open, it replaces their Drop and the others are disabled', () => {
    const ctx = { editable: false, dropAllowed: true, dropping: 'a', organizer: false, over: false };
    expect(playerRow(active, ctx)).toMatchObject({ drop: 'hidden', panel: true });
    expect(playerRow({ id: 'b', status: 'active', display_name: 'Ana' }, ctx)).toMatchObject({ drop: 'disabled', panel: false });
  });

  it('a dropped or disqualified player shows the dropped label and can’t be dropped again', () => {
    for (const p of [dropped, { id: 'x', status: 'disqualified' as const, display_name: 'Ana' }]) {
      expect(playerRow(p, { editable: false, dropAllowed: true, dropping: null, organizer: false, over: false })).toEqual({
        droppedLabel: true, drop: 'hidden', remove: false, panel: false, deleteName: false,
      });
    }
  });

  it('a dropped player still has no Drop while another player’s panel is open', () => {
    expect(playerRow(dropped, { editable: false, dropAllowed: true, dropping: 'a', organizer: false, over: false })).toEqual({
      droppedLabel: true, drop: 'hidden', remove: false, panel: false, deleteName: false,
    });
  });

  it('an open panel stays open even if a refresh loses drop permission (the server has the last word)', () => {
    expect(playerRow(active, { editable: false, dropAllowed: false, dropping: 'a', organizer: false, over: false })).toMatchObject({ panel: true, drop: 'hidden' });
  });

  it('a judge or a signed-out viewer sees no actions', () => {
    expect(playerRow(active, { editable: false, dropAllowed: false, dropping: null, organizer: false, over: false })).toEqual({
      droppedLabel: false, drop: 'hidden', remove: false, panel: false, deleteName: false,
    });
  });

  it('the organizer can delete the name of someone without an account who is done playing', () => {
    const ctx = { editable: false, dropAllowed: true, dropping: null, organizer: true, over: false };
    expect(playerRow(dropped, ctx).deleteName).toBe(true);
    expect(playerRow(active, ctx).deleteName).toBe(false);
    expect(playerRow(active, { ...ctx, over: true }).deleteName).toBe(true);
    expect(playerRow({ ...dropped, user_id: 'u' }, ctx).deleteName).toBe(false);
    expect(playerRow({ ...dropped, display_name: 'Deleted player' }, ctx).deleteName).toBe(false);
    expect(playerRow(dropped, { ...ctx, organizer: false }).deleteName).toBe(false);
  });
});
