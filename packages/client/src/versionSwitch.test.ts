import { describe, expect, it, vi } from 'vitest';
import { isSaving, onAllSaved, whileSaving } from './savingWork';
import { createVersionSwitch } from './versionSwitch';

describe('switching to a new version', () => {
  it('reloads an untouched page at once, and only when there is a new version', () => {
    const reload = vi.fn();
    const v = createVersionSwitch(reload);
    v.newPage();
    v.saved();
    expect(reload).not.toHaveBeenCalled();
    v.newVersion();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('waits for the next page after typing or tapping', () => {
    const reload = vi.fn();
    const v = createVersionSwitch(reload);
    v.touch();
    v.newVersion();
    expect(reload).not.toHaveBeenCalled();
    v.newPage();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('waits until everything is saved, also when saving fails', async () => {
    const reload = vi.fn();
    const v = createVersionSwitch(reload);
    const stop = onAllSaved(v.saved);
    let fail = (_: Error) => {};
    const outer = whileSaving(() => whileSaving(() => new Promise((_, reject) => { fail = reject; })));
    v.newVersion();
    v.newPage();
    expect(isSaving()).toBe(true);
    expect(reload).not.toHaveBeenCalled();
    fail(new Error('offline'));
    await expect(outer).rejects.toThrow('offline');
    expect(reload).toHaveBeenCalledTimes(1);
    stop();
    await whileSaving(async () => {});
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
