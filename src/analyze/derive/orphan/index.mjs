import isOrphan from "./is-orphan.mjs";
import ModuleGraphWithDependencySet from "#graph-utl/module-graph-with-dependency-set.mjs";

/** @import { IFlattenedRuleSet } from "../../../../types/rule-set.mjs" */

function isOrphanRule(pRule) {
  return (
    /* c8 ignore start */
    Object.hasOwn(pRule?.from ?? {}, "orphan")
    /* c8 ignore stop */
  );
}
/**
 * @param {IFlattenedRuleSet} pRuleSet
 * @returns {boolean}
 */
export function hasOrphanRule(pRuleSet) {
  return (
    (pRuleSet?.forbidden ?? []).some(isOrphanRule) ||
    (pRuleSet?.allowed ?? []).some(isOrphanRule)
  );
}

export default function deriveOrphans(
  pModules,
  { skipAnalysisNotInRules, ruleSet },
) {
  if (!skipAnalysisNotInRules || hasOrphanRule(ruleSet)) {
    // Only build the reverse-dependency lookup if at least one zero-dependency
    // module does not already carry its precomputed `dependents` array.
    const lNeedsLookup = pModules.some(
      (pModule) => pModule.dependencies.length === 0 && !pModule.dependents,
    );
    const lModulesWithDependencySet = lNeedsLookup
      ? new ModuleGraphWithDependencySet(pModules)
      : null;

    return pModules.map((pModule) => ({
      ...pModule,
      orphan: isOrphan(pModule, lModulesWithDependencySet),
    }));
  }
  return pModules;
}
