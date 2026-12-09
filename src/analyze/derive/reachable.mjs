/* eslint-disable security/detect-object-injection, no-inline-comments */
/* oxlint-disable no-bitwise */
import {
  matchToModulePath,
  matchToModulePathNot,
} from "#validate/matchers.mjs";
import { getCachedRegExp, extractGroups } from "#utl/regex-util.mjs";

function isReachableRule(pRule) {
  return Object.hasOwn(pRule?.to ?? {}, "reachable");
}

function getReachableRules(pRuleSet) {
  return (pRuleSet?.forbidden ?? [])
    .filter(isReachableRule)
    .concat((pRuleSet?.allowed ?? []).filter(isReachableRule))
    .concat((pRuleSet?.required ?? []).filter(isReachableRule));
}

function isModuleInRuleFrom(pRule) {
  const lRuleFrom = pRule.from ?? pRule.module;
  if (!lRuleFrom) {
    return () => false;
  }
  const lRuleFromPathRE = lRuleFrom.path
    ? getCachedRegExp(lRuleFrom.path)
    : null;
  const lRuleFromPathNotRE = lRuleFrom.pathNot
    ? getCachedRegExp(lRuleFrom.pathNot)
    : null;

  return (pModule) => {
    if (lRuleFromPathRE && !lRuleFromPathRE.test(pModule.source)) {
      return false;
    }
    if (lRuleFromPathNotRE && lRuleFromPathNotRE.test(pModule.source)) {
      return false;
    }
    return true;
  };
}

function isModuleInRuleTo(pRule, pModuleTo, pModuleFrom) {
  const lGroups = pModuleFrom
    ? extractGroups(pRule.from ?? pRule.module, pModuleFrom.source)
    : [];

  return (
    matchToModulePath(pRule, pModuleTo, lGroups) &&
    matchToModulePathNot(pRule, pModuleTo, lGroups)
  );
}

function mergeReachableProperties(pModule, pRule, pIsReachable, pModuleFrom) {
  const lReachables = pModule.reachable || [];
  const lIndexExistingReachable = lReachables.findIndex(
    (pReachable) => pReachable.asDefinedInRule === pRule.name,
  );

  if (lIndexExistingReachable > -1) {
    lReachables[lIndexExistingReachable].value =
      lReachables[lIndexExistingReachable].value || pIsReachable;
    return lReachables;
  }
  lReachables.push({
    value: pIsReachable,
    asDefinedInRule: pRule.name,
    matchedFrom: pModuleFrom,
  });
  return lReachables;
}

function mergeReachesProperties(pFromModule, pToModule, pRule, pPath) {
  const lReaches = pFromModule.reaches || [];
  const lIndexExistingReachable = lReaches.findIndex(
    (pReachable) => pReachable.asDefinedInRule === pRule.name,
  );

  if (lIndexExistingReachable > -1) {
    const lModules =
      lReaches[lIndexExistingReachable].modules /* c8 ignore next */ || [];
    lModules.push({
      source: pToModule.source,
      via: pPath,
    });
    lReaches[lIndexExistingReachable].modules = lModules;
    return lReaches;
  }
  lReaches.push({
    asDefinedInRule: pRule.name,
    modules: [{ source: pToModule.source, via: pPath }],
  });
  return lReaches;
}

function hasCapturingGroups(pRule) {
  const lCapturingGroupPlaceholderRe = /\$[0-9]+/;

  return (
    lCapturingGroupPlaceholderRe.test(pRule?.to?.path ?? "") ||
    lCapturingGroupPlaceholderRe.test(pRule?.to?.pathNot ?? "")
  );
}

/**
 * Builds a dense integer-ID CSR forward + reverse adjacency structure over pGraph.
 *
 * @param {any[]} pGraph
 */
function buildCSRGraph(pGraph) {
  const lNodeCount = pGraph.length;
  /** @type {Map<string, number>} */
  const lNameToId = new Map();
  let lEdgeCount = 0;

  for (let lIndex = 0; lIndex < lNodeCount; lIndex++) {
    const lModule = pGraph[lIndex];
    lNameToId.set(lModule.source, lIndex);
    lEdgeCount += lModule.dependencies ? lModule.dependencies.length : 0;
  }

  const lHead = new Uint32Array(lNodeCount + 1);
  const lEdgeTarget = new Int32Array(lEdgeCount);
  const lEdgeDep = new Array(lEdgeCount);
  const lInDegree = new Uint32Array(lNodeCount);
  let lCursor = 0;
  let lValidEdges = 0;

  for (let lNode = 0; lNode < lNodeCount; lNode++) {
    lHead[lNode] = lCursor;
    const lDeps = pGraph[lNode].dependencies;
    if (lDeps) {
      for (let lDepIdx = 0; lDepIdx < lDeps.length; lDepIdx++) {
        const lDep = lDeps[lDepIdx];
        const lTargetId = lNameToId.get(lDep.resolved);
        if (lTargetId === undefined) {
          lEdgeTarget[lCursor] = -1;
        } else {
          lEdgeTarget[lCursor] = lTargetId;
          lInDegree[lTargetId] += 1;
          lValidEdges += 1;
        }
        lEdgeDep[lCursor] = lDep;
        lCursor += 1;
      }
    }
  }
  lHead[lNodeCount] = lCursor;

  const lRevHead = new Uint32Array(lNodeCount + 1);
  for (let lNode = 0; lNode < lNodeCount; lNode++) {
    lRevHead[lNode + 1] = lRevHead[lNode] + lInDegree[lNode];
  }
  const lWritePos = new Uint32Array(lRevHead.subarray(0, lNodeCount));
  const lRevSource = new Uint32Array(lValidEdges);

  for (let lNode = 0; lNode < lNodeCount; lNode++) {
    for (let lEdge = lHead[lNode]; lEdge < lHead[lNode + 1]; lEdge++) {
      const lTarget = lEdgeTarget[lEdge];
      if (lTarget >= 0) {
        lRevSource[lWritePos[lTarget]] = lNode;
        lWritePos[lTarget] += 1;
      }
    }
  }

  return {
    nodeCount: lNodeCount,
    head: lHead,
    edgeTarget: lEdgeTarget,
    edgeDep: lEdgeDep,
    revHead: lRevHead,
    revSource: lRevSource,
  };
}

function enqueuePredecessors(pNodeId, pCSR, pVisitedBits, pQueue, pTail) {
  let lTail = pTail;
  const lRevSource = pCSR.revSource;
  const lEnd = pCSR.revHead[pNodeId + 1];

  for (let lEdge = pCSR.revHead[pNodeId]; lEdge < lEnd; lEdge++) {
    const lPred = lRevSource[lEdge];
    const lWord = lPred >>> 5;
    const lMask = 1 << (lPred & 31);
    if ((pVisitedBits[lWord] & lMask) === 0) {
      pVisitedBits[lWord] |= lMask;
      pQueue[lTail] = lPred;
      lTail += 1;
    }
  }
  return lTail;
}

function computeCanReachBitmap(pTargetIds, pCSR) {
  const lBitmap = new Uint32Array((pCSR.nodeCount + 31) >>> 5);
  const lQueue = new Int32Array(pCSR.nodeCount);
  let lTail = 0;

  for (let lIndex = 0; lIndex < pTargetIds.length; lIndex++) {
    lTail = enqueuePredecessors(
      pTargetIds[lIndex],
      pCSR,
      lBitmap,
      lQueue,
      lTail,
    );
  }

  let lHead = 0;
  while (lHead < lTail) {
    lTail = enqueuePredecessors(lQueue[lHead], pCSR, lBitmap, lQueue, lTail);
    lHead += 1;
  }

  return lBitmap;
}

function hasBit(pBitmap, pId) {
  return (pBitmap[pId >>> 5] & (1 << (pId & 31))) !== 0;
}

/**
 * Multi-source forward BFS recording up to two distinct origin `from` IDs per
 * visited node (via paths of length >= 1) in flat Int32Arrays.
 */
function computeReachableOrigins(pFromIds, pCSR) {
  const lNodeCount = pCSR.nodeCount;
  const lOrigin1 = new Int32Array(lNodeCount).fill(-1);
  const lOrigin2 = new Int32Array(lNodeCount).fill(-1);
  const lQueueNode = new Int32Array(lNodeCount * 2);
  const lQueueOrigin = new Int32Array(lNodeCount * 2);
  let lTail = 0;

  function recordOrigin(pTarget, pOrigin) {
    if (lOrigin1[pTarget] === -1) {
      lOrigin1[pTarget] = pOrigin;
      lQueueNode[lTail] = pTarget;
      lQueueOrigin[lTail] = pOrigin;
      lTail += 1;
    } else if (lOrigin2[pTarget] === -1 && lOrigin1[pTarget] !== pOrigin) {
      lOrigin2[pTarget] = pOrigin;
      lQueueNode[lTail] = pTarget;
      lQueueOrigin[lTail] = pOrigin;
      lTail += 1;
    }
  }

  const lHeadArr = pCSR.head;
  const lTargets = pCSR.edgeTarget;
  for (let lIndex = 0; lIndex < pFromIds.length; lIndex++) {
    const lFrom = pFromIds[lIndex];
    for (let lEdge = lHeadArr[lFrom]; lEdge < lHeadArr[lFrom + 1]; lEdge++) {
      const lTarget = lTargets[lEdge];
      if (lTarget >= 0) {
        recordOrigin(lTarget, lFrom);
      }
    }
  }

  let lHead = 0;
  while (lHead < lTail) {
    const lCurrent = lQueueNode[lHead];
    const lOrigin = lQueueOrigin[lHead];
    lHead += 1;
    for (
      let lEdge = lHeadArr[lCurrent];
      lEdge < lHeadArr[lCurrent + 1];
      lEdge++
    ) {
      const lTarget = lTargets[lEdge];
      if (lTarget >= 0) {
        recordOrigin(lTarget, lOrigin);
      }
    }
  }

  return { origin1: lOrigin1, origin2: lOrigin2 };
}

function isReachableFromOther(pNodeId, pReachableOrigins) {
  const lO1 = pReachableOrigins.origin1[pNodeId];
  if (lO1 === -1) {
    return false;
  }
  return lO1 !== pNodeId || pReachableOrigins.origin2[pNodeId] !== -1;
}

function isReachableFromBitmap(pTargetId, pFromBitmap, pCSR) {
  const lVisited = new Uint32Array((pCSR.nodeCount + 31) >>> 5);
  const lQueue = new Int32Array(pCSR.nodeCount);
  let lTail = enqueuePredecessors(pTargetId, pCSR, lVisited, lQueue, 0);
  let lHead = 0;

  while (lHead < lTail) {
    const lCurrent = lQueue[lHead];
    lHead += 1;
    if (hasBit(pFromBitmap, lCurrent)) {
      return true;
    }
    lTail = enqueuePredecessors(lCurrent, pCSR, lVisited, lQueue, lTail);
  }
  return false;
}

function findReachableParents(pStartId, pCSR) {
  const lNodeCount = pCSR.nodeCount;
  const lVisited = new Uint32Array((lNodeCount + 31) >>> 5);
  const lParentNode = new Int32Array(lNodeCount).fill(-1);
  const lParentEdge = new Int32Array(lNodeCount).fill(-1);
  const lQueue = new Int32Array(lNodeCount);
  lVisited[pStartId >>> 5] |= 1 << (pStartId & 31);
  lQueue[0] = pStartId;
  let lHead = 0;
  let lTail = 1;
  const lHeadArr = pCSR.head;
  const lTargets = pCSR.edgeTarget;

  while (lHead < lTail) {
    const lCurrent = lQueue[lHead];
    lHead += 1;
    for (
      let lEdge = lHeadArr[lCurrent];
      lEdge < lHeadArr[lCurrent + 1];
      lEdge++
    ) {
      const lTarget = lTargets[lEdge];
      if (lTarget >= 0) {
        const lWord = lTarget >>> 5;
        const lMask = 1 << (lTarget & 31);
        if ((lVisited[lWord] & lMask) === 0) {
          lVisited[lWord] |= lMask;
          lParentNode[lTarget] = lCurrent;
          lParentEdge[lTarget] = lEdge;
          lQueue[lTail] = lTarget;
          lTail += 1;
        }
      }
    }
  }

  return {
    parentNode: lParentNode,
    parentEdge: lParentEdge,
    reachedCount: lTail - 1,
  };
}

function reconstructPath(pTargetId, pParentNode, pParentEdge, pCSR) {
  const lPath = [];
  let lCursor = pTargetId;

  while (pParentNode[lCursor] !== -1) {
    const lDep = pCSR.edgeDep[pParentEdge[lCursor]];
    lPath.push({
      name: lDep.resolved,
      dependencyTypes: lDep.dependencyTypes ?? [],
    });
    lCursor = pParentNode[lCursor];
  }
  lPath.reverse();
  return lPath;
}

function addReachesToModule(
  pGraph,
  pModuleId,
  pCandidateToIds,
  pCSR,
  pReachableRule,
  pCanReachBitmap,
) {
  if (pCanReachBitmap && !hasBit(pCanReachBitmap, pModuleId)) {
    return;
  }
  const { parentNode, parentEdge, reachedCount } = findReachableParents(
    pModuleId,
    pCSR,
  );
  if (reachedCount === 0) {
    return;
  }
  const lFromModule = pGraph[pModuleId];

  for (let lIndex = 0; lIndex < pCandidateToIds.length; lIndex++) {
    const lToId = pCandidateToIds[lIndex];
    if (
      parentNode[lToId] !== -1 &&
      (pCanReachBitmap ||
        isModuleInRuleTo(pReachableRule, pGraph[lToId], lFromModule))
    ) {
      lFromModule.reaches = mergeReachesProperties(
        lFromModule,
        pGraph[lToId],
        pReachableRule,
        reconstructPath(lToId, parentNode, parentEdge, pCSR),
      );
    }
  }
}

function addReachableToModule(
  pGraph,
  pModuleId,
  pReachableRule,
  pFromIds,
  pHasGroups,
  pReachableOrigins,
  pCSR,
) {
  const lModule = pGraph[pModuleId];
  if (!pHasGroups) {
    if (!isModuleInRuleTo(pReachableRule, lModule)) {
      return;
    }
    let lFirstFromId = -1;
    for (let lIndex = 0; lIndex < pFromIds.length; lIndex++) {
      if (pFromIds[lIndex] !== pModuleId) {
        lFirstFromId = pFromIds[lIndex];
        break;
      }
    }
    if (lFirstFromId === -1) {
      return;
    }
    lModule.reachable = mergeReachableProperties(
      lModule,
      pReachableRule,
      isReachableFromOther(pModuleId, pReachableOrigins),
      pGraph[lFirstFromId].source,
    );
    return;
  }

  const lMatchingBitmap = new Uint32Array((pCSR.nodeCount + 31) >>> 5);
  let lFirstMatchId = -1;
  for (let lIndex = 0; lIndex < pFromIds.length; lIndex++) {
    const lFromId = pFromIds[lIndex];
    if (
      pModuleId !== lFromId &&
      isModuleInRuleTo(pReachableRule, lModule, pGraph[lFromId])
    ) {
      if (lFirstMatchId === -1) {
        lFirstMatchId = lFromId;
      }
      lMatchingBitmap[lFromId >>> 5] |= 1 << (lFromId & 31);
    }
  }
  if (lFirstMatchId === -1) {
    return;
  }

  const lIsReachable =
    isReachableFromOther(pModuleId, pReachableOrigins) &&
    isReachableFromBitmap(pModuleId, lMatchingBitmap, pCSR);
  lModule.reachable = mergeReachableProperties(
    lModule,
    pReachableRule,
    lIsReachable,
    pGraph[lFirstMatchId].source,
  );
}

function addReachabilityToGraph(pGraph, pReachableRule, pCSR) {
  const lIsInRuleFrom = isModuleInRuleFrom(pReachableRule);
  const lFromIds = [];
  const lFromBitmap = new Uint32Array((pCSR.nodeCount + 31) >>> 5);

  for (let lIndex = 0; lIndex < pGraph.length; lIndex++) {
    if (lIsInRuleFrom(pGraph[lIndex])) {
      lFromIds.push(lIndex);
      lFromBitmap[lIndex >>> 5] |= 1 << (lIndex & 31);
    }
  }

  const lHasGroups = hasCapturingGroups(pReachableRule);
  const lNeedsReaches =
    pReachableRule.to.reachable === true ||
    pReachableRule.name === "not-in-allowed";
  const lNeedsReachable =
    pReachableRule.to.reachable === false ||
    pReachableRule.name === "not-in-allowed" ||
    Boolean(pReachableRule.module);

  let lCandidateToIds = null;
  let lCanReachBitmap = null;
  if (lNeedsReaches) {
    lCandidateToIds = [];
    if (!lHasGroups) {
      for (let lIndex = 0; lIndex < pGraph.length; lIndex++) {
        if (isModuleInRuleTo(pReachableRule, pGraph[lIndex])) {
          lCandidateToIds.push(lIndex);
        }
      }
      lCanReachBitmap = computeCanReachBitmap(lCandidateToIds, pCSR);
    } else {
      for (let lIndex = 0; lIndex < pGraph.length; lIndex++) {
        lCandidateToIds.push(lIndex);
      }
    }
  }

  const lReachableOrigins = lNeedsReachable
    ? computeReachableOrigins(lFromIds, pCSR)
    : null;

  for (let lIndex = 0; lIndex < pGraph.length; lIndex++) {
    if (lNeedsReaches && hasBit(lFromBitmap, lIndex)) {
      addReachesToModule(
        pGraph,
        lIndex,
        lCandidateToIds,
        pCSR,
        pReachableRule,
        lCanReachBitmap,
      );
    }
    if (lNeedsReachable) {
      addReachableToModule(
        pGraph,
        lIndex,
        pReachableRule,
        lFromIds,
        lHasGroups,
        lReachableOrigins,
        pCSR,
      );
    }
  }
}

function shallowCloneForReachable(pGraph) {
  return pGraph.map((pModule) => ({
    ...pModule,
    ...(pModule.reachable
      ? { reachable: structuredClone(pModule.reachable) }
      : {}),
    ...(pModule.reaches ? { reaches: structuredClone(pModule.reaches) } : {}),
  }));
}

/**
 * Annotates modules in the dependency graph with `reaches` and `reachable`
 * properties for all reachability rules in the rule set.
 *
 * @param {import("../../../types/dependency-cruiser.mjs").IModule[]} pGraph
 * @param {import("../../../types/rule-set.mjs").IFlattenedRuleSet} pRuleSet
 * @returns {import("../../../types/dependency-cruiser.mjs").IModule[]}
 */
export default function deriveReachables(pGraph, pRuleSet) {
  const lReachableRules = pRuleSet ? getReachableRules(pRuleSet) : [];

  if (lReachableRules.length > 0) {
    const lCSR = buildCSRGraph(pGraph);
    const lResultGraph = shallowCloneForReachable(pGraph);

    for (const lRule of lReachableRules) {
      addReachabilityToGraph(lResultGraph, lRule, lCSR);
    }
    return lResultGraph;
  }
  return pGraph;
}
