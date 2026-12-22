// Stage 9: checks a loaded scenario against the default one before it is used.
// returns a list of problems; empty means every tunable value is present with the right kind of value
export function validateScenario(base, cand, path = '') {
  // every tunable value of the base scenario must exist in the candidate, with the same kind of value
  const errs = [];
  for (const [k, bv] of Object.entries(base)) {
    const p = path ? `${path}.${k}` : k, cv = cand?.[k];
    if (cv === undefined) { errs.push(`missing ${p}`); continue; }
    if (bv && typeof bv === 'object' && 'value' in bv && 'unit' in bv) {
      if (!cv || typeof cv !== 'object' || !('value' in cv)) errs.push(`${p} has no value`);
      else if (typeof cv.value !== typeof bv.value) errs.push(`${p} should be ${typeof bv.value}`);
    } else if (bv && typeof bv === 'object' && !Array.isArray(bv)) errs.push(...validateScenario(bv, cv, p));
  }
  return errs;
}
