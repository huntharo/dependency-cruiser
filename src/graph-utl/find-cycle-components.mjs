/* oxlint-disable no-bitwise */
/**
 * Groups the modules that are on a cycle, so callers can quickly tell whether
 * a dependency could be part of one.
 *
 * Two modules end up in the same group when each one can reach the other by
 * following dependencies. So a dependency from a to b can only be part of a
 * cycle when a and b are in the same group. Modules that aren't on any cycle
 * don't get a group.
 *
 * Uses Tarjan's algorithm for strongly connected components.
 *
 * @param {Map<string, string[]>} pGraph module name => names of the modules it depends on
 * @returns {Map<string, number>} module name => group number
 */
export default function findCycleComponents(pGraph) {
  const lNames = Array.from(pGraph.keys());
  const lNodeCount = lNames.length;
  /** @type {Map<string, number>} */
  const lNameToId = new Map();
  let lTotalEdges = 0;

  for (let lIndex = 0; lIndex < lNodeCount; lIndex++) {
    const lName = lNames[lIndex];
    lNameToId.set(lName, lIndex);
    lTotalEdges += pGraph.get(lName).length;
  }

  const lHead = new Uint32Array(lNodeCount + 1);
  const lEdgeTarget = new Int32Array(lTotalEdges);
  let lCursor = 0;

  for (let lIndex = 0; lIndex < lNodeCount; lIndex++) {
    lHead[lIndex] = lCursor;
    for (const lSuccessor of pGraph.get(lNames[lIndex])) {
      const lTargetId = lNameToId.get(lSuccessor);
      lEdgeTarget[lCursor++] = lTargetId === undefined ? -1 : lTargetId;
    }
  }
  lHead[lNodeCount] = lCursor;

  const lCompIds = findCycleComponentsCSR(lNodeCount, lHead, lEdgeTarget);
  /** @type {Map<string, number>} */
  const lReturnValue = new Map();
  for (let lIndex = 0; lIndex < lNodeCount; lIndex++) {
    if (lCompIds[lIndex] >= 0) {
      lReturnValue.set(lNames[lIndex], lCompIds[lIndex]);
    }
  }
  return lReturnValue;
}

function hasSelfLoop(pNode, pHead, pEdgeTarget) {
  const lEnd = pHead[pNode + 1];
  for (let lEdge = pHead[pNode]; lEdge < lEnd; lEdge++) {
    if (pEdgeTarget[lEdge] === pNode) {
      return true;
    }
  }
  return false;
}

function closeCSRComponent(pRoot, pState, pHead, pEdgeTarget) {
  let lPopPos = pState.compTop;
  let lCount = 0;

  do {
    lPopPos -= 1;
    lCount += 1;
  } while (pState.compStack[lPopPos] !== pRoot);

  const lIsCycle = lCount > 1 || hasSelfLoop(pRoot, pHead, pEdgeTarget);

  while (pState.compTop > lPopPos) {
    pState.compTop -= 1;
    const lMember = pState.compStack[pState.compTop];
    pState.onStack[lMember >>> 5] &= ~(1 << (lMember & 31));
    if (lIsCycle) {
      pState.compId[lMember] = pState.nextComp;
    }
  }
  if (lIsCycle) {
    pState.nextComp += 1;
  }
}

/**
 * Iterative Tarjan SCC on a dense integer-ID CSR graph using flat TypedArrays
 * and a 1-bit-per-node `onStack` bitmap (zero per-node object allocations).
 *
 * @param {number} pNodeCount
 * @param {Uint32Array} pHead
 * @param {Int32Array} pEdgeTarget
 * @returns {Int32Array} component ID per node (`-1` if not on any cycle)
 */
export function findCycleComponentsCSR(pNodeCount, pHead, pEdgeTarget) {
  const lIndex = new Int32Array(pNodeCount).fill(-1);
  const lLow = new Int32Array(pNodeCount);
  const lDfsNode = new Int32Array(pNodeCount);
  const lDfsEdge = new Int32Array(pNodeCount);
  const lState = {
    onStack: new Uint32Array((pNodeCount + 31) >>> 5),
    compStack: new Int32Array(pNodeCount),
    compTop: 0,
    compId: new Int32Array(pNodeCount).fill(-1),
    nextComp: 0,
  };
  let lNextIndex = 0;

  function pushNode(pNode, pTop) {
    lIndex[pNode] = lNextIndex;
    lLow[pNode] = lNextIndex;
    lNextIndex += 1;
    lState.compStack[lState.compTop] = pNode;
    lState.compTop += 1;
    lState.onStack[pNode >>> 5] |= 1 << (pNode & 31);
    lDfsNode[pTop] = pNode;
    lDfsEdge[pTop] = pHead[pNode];
  }

  for (let lStart = 0; lStart < pNodeCount; lStart++) {
    if (lIndex[lStart] !== -1) {
      continue;
    }
    let lTop = 0;
    pushNode(lStart, 0);

    while (lTop >= 0) {
      const lNode = lDfsNode[lTop];
      const lEdge = lDfsEdge[lTop];

      if (lEdge < pHead[lNode + 1]) {
        lDfsEdge[lTop] = lEdge + 1;
        const lTarget = pEdgeTarget[lEdge];
        if (lTarget < 0) {
          continue;
        }
        if (lIndex[lTarget] === -1) {
          lTop += 1;
          pushNode(lTarget, lTop);
        } else if (
          (lState.onStack[lTarget >>> 5] & (1 << (lTarget & 31))) !== 0 &&
          lIndex[lTarget] < lLow[lNode]
        ) {
          lLow[lNode] = lIndex[lTarget];
        }
      } else {
        lTop -= 1;
        if (lTop >= 0 && lLow[lNode] < lLow[lDfsNode[lTop]]) {
          lLow[lDfsNode[lTop]] = lLow[lNode];
        }
        if (lLow[lNode] === lIndex[lNode]) {
          closeCSRComponent(lNode, lState, pHead, pEdgeTarget);
        }
      }
    }
  }

  return lState.compId;
}
