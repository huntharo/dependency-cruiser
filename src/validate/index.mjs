import matchModuleRule from "./match-module-rule.mjs";
import matchDependencyRule from "./match-dependency-rule.mjs";
import violatesRequiredRule from "./violates-required-rule.mjs";
import matchFolderRule from "./match-folder-dependency-rule.mjs";

/**
 * @import { IValidationResult } from "./index.d.ts";
 */

const SEVERITY_TO_INT = {
  error: 1,
  warn: 2,
  info: 3,
};

const VALID_RESULT = Object.freeze({ valid: true });

/** @type {WeakMap<object, Map<object, { allowed: any[], forbidden: any[], required: any[] }>>} */
const INTERESTING_RULES_CACHE = new WeakMap();

function getInterestingRules(pRuleSet, pMatchModule) {
  pRuleSet.forbidden = pRuleSet.forbidden || [];
  let lByMatcher = INTERESTING_RULES_CACHE.get(pRuleSet);
  if (!lByMatcher) {
    lByMatcher = new Map();
    INTERESTING_RULES_CACHE.set(pRuleSet, lByMatcher);
  }
  let lEntry = lByMatcher.get(pMatchModule);
  if (!lEntry) {
    lEntry = {
      allowed: (pRuleSet.allowed ?? []).filter(pMatchModule.isInteresting),
      forbidden: pRuleSet.forbidden.filter(pMatchModule.isInteresting),
      required: (pRuleSet.required ?? []).filter(pMatchModule.isInteresting),
    };
    lByMatcher.set(pMatchModule, lEntry);
  }
  return lEntry;
}

function compareSeverity(pFirst, pSecond) {
  return SEVERITY_TO_INT[pFirst.severity] - SEVERITY_TO_INT[pSecond.severity];
}

/**
 *
 * @param {*} pRuleSet
 * @param {*} pFrom
 * @param {*} pTo
 * @param {*} pMatchModule
 * @returns {IValidationResult}
 */
function validateAgainstRules(pRuleSet, pFrom, pTo, pMatchModule) {
  const {
    allowed: lAllowed,
    forbidden: lForbidden,
    required: lRequired,
  } = getInterestingRules(pRuleSet, pMatchModule);

  let lViolations = null;
  const lMatcher =
    lAllowed.length > 0 || lForbidden.length > 0
      ? pMatchModule.match(pFrom, pTo)
      : null;

  if (lAllowed.length > 0 && !lAllowed.some(lMatcher)) {
    lViolations = [
      {
        severity: pRuleSet.allowedSeverity,
        name: "not-in-allowed",
      },
    ];
  }

  for (let lIndex = 0; lIndex < lForbidden.length; lIndex++) {
    const lRule = lForbidden[lIndex];
    if (lMatcher(lRule)) {
      lViolations ??= [];
      lViolations.push({
        severity: lRule.severity,
        name: lRule.name,
      });
    }
  }

  for (let lIndex = 0; lIndex < lRequired.length; lIndex++) {
    const lRule = lRequired[lIndex];
    if (violatesRequiredRule(lRule, pFrom)) {
      lViolations ??= [];
      lViolations.push({
        severity: lRule.severity,
        name: lRule.name,
      });
    }
  }

  if (!lViolations) {
    return VALID_RESULT;
  }
  if (lViolations.length > 1) {
    lViolations.sort(compareSeverity);
  }
  return {
    valid: false,
    rules: lViolations,
  };
}

export function validateModule(pRuleSet, pModule) {
  return validateAgainstRules(pRuleSet, pModule, {}, matchModuleRule);
}

export function validateDependency(pRuleSet, pFrom, pTo) {
  return validateAgainstRules(pRuleSet, pFrom, pTo, matchDependencyRule);
}

export function validateFolder(pRuleSet, pFromFolder, pToFolder) {
  return validateAgainstRules(
    pRuleSet,
    pFromFolder,
    pToFolder,
    matchFolderRule,
  );
}
