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

// Scenarios saved before storms and orders existed: fill in what they lack, so they still load. Orders are checked too,
// because they are a list and the check above only looks at settings.
export function upgradeScenario(base, cand) {
  if (!cand || typeof cand !== 'object') return cand;
  cand.orders ??= structuredClone(base.orders);
  if (cand.events && !cand.events.tonight) cand.events.tonight = structuredClone(base.events.tonight);
  if (Array.isArray(cand.orders.value)) cand.orders.value = cand.orders.value.filter((o) => o && Number.isFinite(o.t)
    && (o.type === 'recall' ? Number.isInteger(o.sector) : ['close', 'storm'].includes(o.type) && typeof o.base === 'string' && o.hours > 0 && o.hours <= 24));
  return cand;
}
