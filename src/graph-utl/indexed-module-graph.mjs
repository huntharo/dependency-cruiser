/* eslint-disable security/detect-object-injection */
/* oxlint-disable no-bitwise */
import { findCycleComponentsCSR } from "./find-cycle-components.mjs";

/**
 * @import { IFolderDependency, IDependency, IFolder, IModule } from "../../types/cruise-result.mjs"
 * @import { DependencyType, IMiniDependency } from "../../types/shared-types.mjs"
 *
 * @typedef {(IDependency|IFolderDependency) & {name:string; dependencyTypes?: DependencyType[]}} IEdge
 * @typedef {IModule|IFolder} IModuleOrFolder
 * @typedef {IModuleOrFolder & {dependencies: IEdge[]}} IVertex
 */

function getEdgeName(pDependency) {
  return pDependency.name ? pDependency.name : pDependency.resolved;
}

export default class IndexedModuleGraph {
  /** @type {number} */
  #nodeCount;
  /** @type {Map<string, number>} */
  #nameToId;
  /** @type {string[]} */
  #idToName;
  /** @type {IModuleOrFolder[]} */
  #modules;
  /** @type {Uint32Array} */
  #head;
  /** @type {Int32Array} */
  #edgeTarget;
  /** @type {(IDependency|IFolderDependency)[]} */
  #edgeRef;
  /** @type {Int32Array|null} */
  #cycleComponents = null;
  /** @type {Uint32Array|null} */
  #sccHead = null;
  /** @type {Int32Array|null} */
  #sccTarget = null;
  /** @type {Int32Array|null} */
  #sccEdgeIdx = null;
  /** @type {Int32Array|null} */
  #visitedAt = null;
  #clock = 0;
  #searchStart = 0;

  /**
   * @param {IModuleOrFolder[]} pModules
   * @param {string} pIndexAttribute
   */
  constructor(pModules, pIndexAttribute = "source") {
    const lCount = pModules.length;
    this.#nodeCount = lCount;
    this.#modules = pModules;
    const lNameToId = new Map();
    const lIdToName = new Array(lCount);
    let lTotalEdges = 0;

    for (let lIndex = 0; lIndex < lCount; lIndex++) {
      const lModule = pModules[lIndex];
      const lName = lModule[pIndexAttribute];
      lNameToId.set(lName, lIndex);
      lIdToName[lIndex] = lName;
      lTotalEdges += lModule.dependencies ? lModule.dependencies.length : 0;
    }

    this.#nameToId = lNameToId;
    this.#idToName = lIdToName;

    const lHead = new Uint32Array(lCount + 1);
    const lEdgeTarget = new Int32Array(lTotalEdges);
    const lEdgeRef = new Array(lTotalEdges);
    let lCursor = 0;

    for (let lIndex = 0; lIndex < lCount; lIndex++) {
      lHead[lIndex] = lCursor;
      const lDeps = pModules[lIndex].dependencies;
      if (lDeps) {
        for (let lDepIdx = 0; lDepIdx < lDeps.length; lDepIdx++) {
          const lDep = lDeps[lDepIdx];
          const lTargetId = lNameToId.get(getEdgeName(lDep));
          lEdgeTarget[lCursor] = lTargetId === undefined ? -1 : lTargetId;
          lEdgeRef[lCursor] = lDep;
          lCursor += 1;
        }
      }
    }
    lHead[lCount] = lCursor;

    this.#head = lHead;
    this.#edgeTarget = lEdgeTarget;
    this.#edgeRef = lEdgeRef;
  }

  /**
   * @param {string} pName
   * @returns {IVertex|undefined}
   */
  findVertexByName(pName) {
    const lId = this.#nameToId.get(pName);
    if (lId === undefined) {
      return undefined;
    }
    const lModule = this.#modules[lId];
    return {
      ...lModule,
      dependencies: (lModule.dependencies ?? []).map((pDependency) => ({
        ...pDependency,
        name: getEdgeName(pDependency),
      })),
    };
  }

  /**
   * @param {string} pName - the name of the module to find transitive dependents of.
   * @param {number} pMaxDepth - the maximum depth to search for dependents.
   * @param {number} pDepth - technical parameter - best to leave out of direct calls
   * @param {Set<string>} pVisited - technical parameter - best to leave out of direct calls
   * @returns {Array<string>}
   */
  findTransitiveDependents(
    pName,
    pMaxDepth = 0,
    pDepth = 0,
    pVisited = new Set(),
  ) {
    const lId = this.#nameToId.get(pName);
    if (lId === undefined || (pMaxDepth && pDepth > pMaxDepth)) {
      return [];
    }
    const lModule = this.#modules[lId];
    const lDependents = lModule.dependents || [];
    pVisited.add(pName);

    for (const lDependent of lDependents) {
      if (!pVisited.has(lDependent)) {
        this.findTransitiveDependents(
          lDependent,
          pMaxDepth,
          pDepth + 1,
          pVisited,
        );
      }
    }
    return Array.from(pVisited);
  }

  /**
   * @param {string} pName - the name of the module to find transitive dependencies of.
   * @param {number} pMaxDepth - the maximum depth to search for dependencies
   * @param {number} pDepth - technical parameter - best to leave out of direct calls
   * @param {Set<string>} pVisited - technical parameter - best to leave out of direct calls
   * @returns {Array<string>}
   */
  findTransitiveDependencies(
    pName,
    pMaxDepth = 0,
    pDepth = 0,
    pVisited = new Set(),
  ) {
    const lId = this.#nameToId.get(pName);
    if (lId === undefined || (pMaxDepth && pDepth > pMaxDepth)) {
      return [];
    }
    pVisited.add(pName);

    const lEnd = this.#head[lId + 1];
    for (let lEdge = this.#head[lId]; lEdge < lEnd; lEdge++) {
      const lTargetName = getEdgeName(this.#edgeRef[lEdge]);
      if (!pVisited.has(lTargetName)) {
        this.findTransitiveDependencies(
          lTargetName,
          pMaxDepth,
          pDepth + 1,
          pVisited,
        );
      }
    }
    return Array.from(pVisited);
  }

  /**
   * @param {number} pEdgeIdx
   * @returns {IMiniDependency}
   */
  #geldEdge(pEdgeIdx) {
    const lEdge = this.#edgeRef[pEdgeIdx];
    return {
      name: getEdgeName(lEdge),
      dependencyTypes: lEdge.dependencyTypes ?? [],
    };
  }

  /**
   * @param {string} pFrom
   * @param {string} pTo
   * @param {Set<string>} pVisited
   * @returns {Array<IMiniDependency>}
   */
  getPath(pFrom, pTo, pVisited = new Set()) {
    const lFromId = this.#nameToId.get(pFrom);
    pVisited.add(pFrom);

    if (lFromId === undefined) {
      return [];
    }
    const lEnd = this.#head[lFromId + 1];
    for (let lEdge = this.#head[lFromId]; lEdge < lEnd; lEdge++) {
      const lTargetName = getEdgeName(this.#edgeRef[lEdge]);
      if (!pVisited.has(lTargetName)) {
        if (lTargetName === pTo) {
          return [this.#geldEdge(lEdge)];
        }
        const lCandidatePath = this.getPath(lTargetName, pTo, pVisited);
        if (lCandidatePath.length > 0) {
          return [this.#geldEdge(lEdge)].concat(lCandidatePath);
        }
      }
    }

    return [];
  }

  /**
   * Computed once per graph, on first use.
   *
   * @returns {Int32Array} component ID per node (`-1` if not on a cycle)
   */
  #getCycleComponents() {
    this.#cycleComponents ??= findCycleComponentsCSR(
      this.#nodeCount,
      this.#head,
      this.#edgeTarget,
    );
    return this.#cycleComponents;
  }

  /**
   * Builds a compact CSR sub-graph containing only edges within each cycle SCC.
   */
  #ensureSccGraph() {
    if (this.#sccHead !== null) {
      return;
    }
    const lCompId = this.#getCycleComponents();
    const lCount = this.#nodeCount;
    const lHead = this.#head;
    const lTargets = this.#edgeTarget;
    let lSccEdges = 0;

    for (let lNode = 0; lNode < lCount; lNode++) {
      const lComp = lCompId[lNode];
      if (lComp < 0) {
        continue;
      }
      for (let lEdge = lHead[lNode]; lEdge < lHead[lNode + 1]; lEdge++) {
        const lTarget = lTargets[lEdge];
        if (lTarget >= 0 && lCompId[lTarget] === lComp) {
          lSccEdges += 1;
        }
      }
    }

    const lSccHead = new Uint32Array(lCount + 1);
    const lSccTarget = new Int32Array(lSccEdges);
    const lSccEdgeIdx = new Int32Array(lSccEdges);
    let lCursor = 0;

    for (let lNode = 0; lNode < lCount; lNode++) {
      lSccHead[lNode] = lCursor;
      const lComp = lCompId[lNode];
      if (lComp >= 0) {
        for (let lEdge = lHead[lNode]; lEdge < lHead[lNode + 1]; lEdge++) {
          const lTarget = lTargets[lEdge];
          if (lTarget >= 0 && lCompId[lTarget] === lComp) {
            lSccTarget[lCursor] = lTarget;
            lSccEdgeIdx[lCursor] = lEdge;
            lCursor += 1;
          }
        }
      }
    }
    lSccHead[lCount] = lCursor;

    this.#sccHead = lSccHead;
    this.#sccTarget = lSccTarget;
    this.#sccEdgeIdx = lSccEdgeIdx;
    this.#visitedAt = new Int32Array(lCount);
  }

  /**
   * @param {number} pInitialId
   * @param {number} pCurrentEdgeIdx
   * @param {number} pCurrentId
   * @returns {Array<IMiniDependency>}
   */
  #getCycle(pInitialId, pCurrentEdgeIdx, pCurrentId) {
    const lSearchStart = this.#searchStart;
    const lEnteredAt = this.#clock;
    const lStart = this.#sccHead[pCurrentId];
    const lEnd = this.#sccHead[pCurrentId + 1];
    const lSccTarget = this.#sccTarget;
    const lSccEdgeIdx = this.#sccEdgeIdx;
    const lVisitedAt = this.#visitedAt;

    for (let lIndex = lStart; lIndex < lEnd; lIndex++) {
      if (lSccTarget[lIndex] === pInitialId) {
        return pInitialId === pCurrentId
          ? [this.#geldEdge(lSccEdgeIdx[lIndex])]
          : [
              this.#geldEdge(pCurrentEdgeIdx),
              this.#geldEdge(lSccEdgeIdx[lIndex]),
            ];
      }
    }

    for (let lIndex = lStart; lIndex < lEnd; lIndex++) {
      const lTarget = lSccTarget[lIndex];
      const lTargetVisited = lVisitedAt[lTarget];

      if (lTargetVisited <= lSearchStart || lTargetVisited > lEnteredAt) {
        if (lTargetVisited <= lSearchStart) {
          this.#clock += 1;
          lVisitedAt[lTarget] = this.#clock;
        }
        const lCycle = this.#getCycle(pInitialId, lSccEdgeIdx[lIndex], lTarget);

        if (
          lCycle.length > 0 &&
          !lCycle.some((pSome) => pSome.name === this.#idToName[pCurrentId])
        ) {
          return [this.#geldEdge(pCurrentEdgeIdx), ...lCycle];
        }
      }
    }
    return [];
  }

  /**
   * Returns the first non-zero length path from pInitialSource to pInitialSource
   * Returns the empty array if there is no such path
   *
   * @param {string} pInitialSource
   * @param {string} pCurrentSource
   * @returns {Array<IMiniDependency>}
   */
  getCycle(pInitialSource, pCurrentSource) {
    const lInitialId = this.#nameToId.get(pInitialSource);
    const lCurrentId = this.#nameToId.get(pCurrentSource);

    if (lInitialId === undefined || lCurrentId === undefined) {
      return [];
    }
    const lCycleComponents = this.#getCycleComponents();
    const lCycleComponent = lCycleComponents[lInitialId];

    if (
      lCycleComponent < 0 ||
      lCycleComponent !== lCycleComponents[lCurrentId]
    ) {
      return [];
    }

    let lCurrentEdgeIdx = -1;
    for (
      let lEdge = this.#head[lInitialId];
      lEdge < this.#head[lInitialId + 1];
      lEdge++
    ) {
      if (this.#edgeTarget[lEdge] === lCurrentId) {
        lCurrentEdgeIdx = lEdge;
        break;
      }
    }

    if (lCurrentEdgeIdx < 0) {
      return [];
    }
    this.#ensureSccGraph();
    this.#searchStart = this.#clock;
    return this.#getCycle(lInitialId, lCurrentEdgeIdx, lCurrentId);
  }
}
