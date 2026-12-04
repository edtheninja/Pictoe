/** How long a pause ends a run of key presses. */
export const KEY_BURST_IDLE_MS = 500;

export type KeyBurst = {
  /** Call for every key press that adjusts a slider. Records one history step per run. */
  press: () => void;
  /** Ends the run now, so the next press starts a new step (blur, a pointer press, any other key). */
  close: () => void;
};

/**
 * Groups key presses on a slider into one history step, the way a drag is one step. The first
 * press of a run calls `record`; every later press inside the run only keeps it open. A run
 * ends after `idleMs` with no press, or when `close` is called. A held key is one run, since
 * its repeats arrive faster than the idle time.
 */
export function createKeyBurst(record: () => void, idleMs: number = KEY_BURST_IDLE_MS): KeyBurst {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const close = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const press = () => {
    if (timer === null) record();
    else clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
    }, idleMs);
  };

  return { press, close };
}
