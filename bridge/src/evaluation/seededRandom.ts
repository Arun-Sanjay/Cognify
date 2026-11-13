// A small seeded pseudo-random generator, so a bootstrap interval (and the
// synthetic data in the tests) comes out the same on every run: a report's
// numbers must be reproducible from its CSV and its seed.
//
// mulberry32 (Tommy Ettinger's 32-bit generator): fast, passes the usual
// statistical batteries well enough for resampling, and needs no dependency.
// Not for anything security-related.

export type RandomSource = () => number;

/** Uniform numbers in [0, 1) from a 32-bit seed. */
export function seededRandom(seed: number): RandomSource {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** A whole number in [0, exclusiveUpperBound). */
export function randomIndex(random: RandomSource, exclusiveUpperBound: number): number {
  return Math.floor(random() * exclusiveUpperBound);
}

/** A standard normal draw (Box–Muller), for synthetic data. */
export function randomStandardNormal(random: RandomSource): number {
  // 1 − u keeps the logarithm's argument in (0, 1].
  const radius = Math.sqrt(-2 * Math.log(1 - random()));
  return radius * Math.cos(2 * Math.PI * random());
}
