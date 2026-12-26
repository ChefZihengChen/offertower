// The match score as shown. lib/match.ts adds up the parts (score-weights.ts: direction 35, skills 20, level 25, place 10, major 10, less the
// points for "not for me" marks and the posting's age) into a raw score of 0-100. Most fitting jobs land between 40 and 65
// there, which reads like a failing grade. The shown score puts the raw one on a gentler scale: 10 × the square root of it.
//
//   raw   0  10  20  30  40  45  50  60  70  80  90  100
//   shown 0  32  45  55  63  67  71  77  84  89  95  100
//
// It only ever goes up with the raw score, so it changes no order: jobs are still ordered by the raw score (two raw scores
// can round to the same shown one). Plain module, no server code.
// The pages and the AI's instructions show only the shown score and do not go into this scale (product owner, 2026-12-26).

/** The shown match score for a raw one (0-100, either may be fractional; the answer is a whole number 0-100). */
export function curveScore(raw: number): number {
  const r = Math.max(0, Math.min(100, Number(raw) || 0));
  return Math.round(10 * Math.sqrt(r));
}
