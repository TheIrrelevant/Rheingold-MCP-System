/*
 * ---metadata---
 * type: app-source
 * @description: Finds a run of items (signs of a text, lines of a file) in a longer list in one pass (Knuth-Morris-Pratt), so repeating content costs no more than any other. Used for quotes (GAT-04b) and patches (REL-04a).
 * @layer: shared
 * @depends: none
 * last-updated: 2026-12-22
 * last-model: claude-opus-5-6
 * last-change: create, moved out of features/gates/logic/quote.ts (REL-04a review 1, F5)
 */

/** Every place of `wanted` (not empty) in `all` from `first` on, overlapping ones too. */
export function* findRuns<T>(all: ArrayLike<T>, wanted: ArrayLike<T>, first = 0): Generator<number> {
  const back = [0];
  for (let i = 1, fit = 0; i < wanted.length; i++) {
    while (fit && wanted[i] !== wanted[fit]) fit = back[fit - 1];
    back.push(wanted[i] === wanted[fit] ? ++fit : fit);
  }
  for (let i = first, fit = 0; i < all.length; i++) {
    while (fit && all[i] !== wanted[fit]) fit = back[fit - 1];
    if (all[i] === wanted[fit]) fit++;
    if (fit < wanted.length) continue;
    yield i + 1 - fit;
    fit = back[fit - 1];
  }
}
