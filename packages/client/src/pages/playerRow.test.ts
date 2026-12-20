import { describe, it, expect } from 'vitest';
import { playerRow } from './playerRow';

// What a row of the player list offers. Before the start the TO can remove
// players; after it they can drop active ones, one at a time (the open drop
// panel replaces that player's Drop button and disables the others).
describe('playerRow', () => {
  const active = { id: 'a', status: 'active' as const };
  const dropped = { id: 'd', status: 'dropped' as const };

  it('before the start, the organizer gets Remove and no Drop', () => {
    expect(playerRow(active, { editable: true, dropAllowed: false, dropping: null })).toEqual({
      droppedLabel: false, drop: 'hidden', remove: true, panel: false,
    });
  });

  it('after the start, an active player has an enabled Drop and no Remove', () => {
    expect(playerRow(active, { editable: false, dropAllowed: true, dropping: null })).toEqual({
      droppedLabel: false, drop: 'enabled', remove: false, panel: false,
    });
  });

  it('while one player’s drop panel is open, it replaces their Drop and the others are disabled', () => {
    const ctx = { editable: false, dropAllowed: true, dropping: 'a' };
    expect(playerRow(active, ctx)).toMatchObject({ drop: 'hidden', panel: true });
    expect(playerRow({ id: 'b', status: 'active' }, ctx)).toMatchObject({ drop: 'disabled', panel: false });
  });

  it('a dropped or disqualified player shows the dropped label and can’t be dropped again', () => {
    for (const p of [dropped, { id: 'x', status: 'disqualified' as const }]) {
      expect(playerRow(p, { editable: false, dropAllowed: true, dropping: null })).toEqual({
        droppedLabel: true, drop: 'hidden', remove: false, panel: false,
      });
    }
  });

  it('a dropped player still has no Drop while another player’s panel is open', () => {
    expect(playerRow(dropped, { editable: false, dropAllowed: true, dropping: 'a' })).toEqual({
      droppedLabel: true, drop: 'hidden', remove: false, panel: false,
    });
  });

  it('an open panel stays open even if a refresh loses drop permission (the server has the last word)', () => {
    expect(playerRow(active, { editable: false, dropAllowed: false, dropping: 'a' })).toMatchObject({ panel: true, drop: 'hidden' });
  });

  it('a judge or a signed-out viewer sees no actions', () => {
    expect(playerRow(active, { editable: false, dropAllowed: false, dropping: null })).toEqual({
      droppedLabel: false, drop: 'hidden', remove: false, panel: false,
    });
  });
});
