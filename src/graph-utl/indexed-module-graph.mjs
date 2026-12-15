/* eslint-disable security/detect-object-injection */
import findCycleComponents from "./find-cycle-components.mjs";

/**
 * @import { IFolderDependency, IDependency, IFolder, IModule } from "../../types/cruise-result.mjs"
 * @import { DependencyType, IMiniDependency } from "../../types/shared-types.mjs"
 
* @typedef {(IDependency|IFolderDependency) & {name:string; dependencyTypes?: DependencyType[]}} IEdge
 * @typedef {IModule|IFolder} IModuleOrFolder
 * @typedef {IModuleOrFolder & {dependencies: IEdge[]}} IVertex
 * @typedef {{name: string; edges: IEdge[]; targets: ICycleVertex[]; visitedAt: number}} ICycleVertex
 */

export default class IndexedModuleGraph {
  #indexedGraph;
  /** @type {Map<string, number>|undefined} */
  #cycleComponents;
  /** @type {Map<string, ICycleVertex>|undefined} */
  #cycleVertices;
  #clock = 0;
  #searchStart = 0;
  /**
   * @param {IModuleOrFolder} pModule
   * @returns {IVertex}
   */
  #normalizeModule(pModule) {
    return {
      ...pModule,
      dependencies: (pModule?.dependencies ?? []).map((pDependency) => ({
        ...pDependency,
        name: pDependency.name ? pDependency.name : pDependency.resolved,
      })),
    };
  }

  #init(pModules, pIndexAttribute) {
    this.#indexedGraph = new Map(
      pModules.map((pModule) => [
        pModule[pIndexAttribute],
        this.#normalizeModule(pModule),
      ]),
    );
  }

  /**
   * @param {import("../../types/dependency-cruiser.mjs").IModule[]} pModules
   * @param {string} pIndexAttribute
   */
  constructor(pModules, pIndexAttribute = "source") {
    this.#init(pModules, pIndexAttribute);
  }

  /**
   * @param {string} pName
   * @returns {IVertex}
   */
  findVertexByName(pName) {
    return this.#indexedGraph.get(pName);
  }

  /**
   * @param {string} pName
   * @param {number} pMaxDepth
   * @param {(pVertex: IVertex) => string[]} pNeighbors
   * @returns {string[]}
   */
  #findTransitiveNeighbors(pName, pMaxDepth, pNeighbors) {
    if (!this.#indexedGraph.has(pName)) {
      return [];
    }
    const lVisited = new Set([pName]);
    const lMaxDepth = pMaxDepth || Infinity;
    let lLayer = [pName];

    for (let lDepth = 0; lLayer.length > 0 && lDepth < lMaxDepth; lDepth++) {
      const lNextLayer = [];
      for (const lName of lLayer) {
        for (const lNeighbor of pNeighbors(this.#indexedGraph.get(lName))) {
          if (!lVisited.has(lNeighbor) && this.#indexedGraph.has(lNeighbor)) {
            lVisited.add(lNeighbor);
            lNextLayer.push(lNeighbor);
          }
        }
      }
      lLayer = lNextLayer;
    }
    return Array.from(lVisited);
  }

  /**
   * @param {string} pName - starting module
   * @param {number} pMaxDepth - maximum distance, or zero for all dependents
   * @returns {string[]}
   */
  findTransitiveDependents(pName, pMaxDepth = 0) {
    return this.#findTransitiveNeighbors(
      pName,
      pMaxDepth,
      (pModule) => pModule.dependents ?? [],
    );
  }

  /**
   * @param {string} pName - starting module
   * @param {number} pMaxDepth - maximum distance, or zero for all dependencies
   * @returns {string[]}
   */
  findTransitiveDependencies(pName, pMaxDepth = 0) {
    return this.#findTransitiveNeighbors(pName, pMaxDepth, (pModule) =>
      pModule.dependencies.map(({ name }) => name),
    );
  }

  /**
   *
   * @param {IEdge} pEdge
   * @returns {IMiniDependency}
   */
  #geldEdge(pEdge) {
    return {
      name: pEdge.name,
      dependencyTypes: pEdge.dependencyTypes ?? [],
    };
  }

  /**
   * @param {string} pFrom
   * @param {string} pTo
   * @param {Set<string>} pVisited
   * @returns {Array<IMiniDependency>}
   */
  getPath(pFrom, pTo, pVisited = new Set()) {
    /** @type {IVertex} */
    const lFromNode = this.#indexedGraph.get(pFrom);

    pVisited.add(pFrom);

    if (!lFromNode) {
      return [];
    }
    for (const lDependency of lFromNode.dependencies) {
      if (!pVisited.has(lDependency.name)) {
        if (lDependency.name === pTo) {
          return [this.#geldEdge(lDependency)];
        }
        const lCandidatePath = this.getPath(lDependency.name, pTo, pVisited);

        if (lCandidatePath.length > 0) {
          return [this.#geldEdge(lDependency)].concat(lCandidatePath);
        }
      }
    }

    return [];
  }

  /**
   * Computed once per graph, on first use.
   *
   * @returns {Map<string, number>} module name => the strongly connected
   *          component it's in. Only has entries for modules on a cycle.
   */
  #getCycleComponents() {
    this.#cycleComponents ??= findCycleComponents(
      new Map(
        Array.from(this.#indexedGraph, ([pName, pVertex]) => [
          pName,
          pVertex.dependencies.map(({ name }) => name),
        ]),
      ),
    );
    return this.#cycleComponents;
  }

  /**
   * Computed once per graph, on first use.
   *
   * @returns {Map<string, ICycleVertex>} module name => the module with only
   *          the dependencies that stay within its strongly connected
   *          component. Only has entries for modules on a cycle.
   */
  #getCycleVertices() {
    if (!this.#cycleVertices) {
      const lCycleComponents = this.#getCycleComponents();
      /** @type {Map<string, ICycleVertex>} */
      const lCycleVertices = new Map();

      for (const lName of lCycleComponents.keys()) {
        lCycleVertices.set(lName, {
          name: lName,
          edges: [],
          targets: [],
          visitedAt: 0,
        });
      }
      for (const [lName, lCycleVertex] of lCycleVertices) {
        const lCycleComponent = lCycleComponents.get(lName);

        for (const lDependency of this.#indexedGraph.get(lName).dependencies) {
          // eslint-disable-next-line max-depth
          if (lCycleComponents.get(lDependency.name) === lCycleComponent) {
            lCycleVertex.edges.push(lDependency);
            lCycleVertex.targets.push(lCycleVertices.get(lDependency.name));
          }
        }
      }
      this.#cycleVertices = lCycleVertices;
    }
    return this.#cycleVertices;
  }

  /**
   * Returns the first non-zero length path from pInitialSource to pInitialSource
   * Returns the empty array if there is no such path
   *
   * A vertex counts as visited in the current search when its visitedAt is
   * later than the search's start. The edges a vertex follows are the ones
   * to vertices that weren't visited yet when the search entered it.
   *
   * @param {ICycleVertex} pInitialVertex the node to be tested
   * @param {IEdge} pCurrentDependency The 'to' node to be traversed as a dependency object of the previous 'from' traversed
   * @param {ICycleVertex} pCurrentVertex the vertex pCurrentDependency points to
   * @returns {Array<IMiniDependency>} see description above
   */
  #getCycle(pInitialVertex, pCurrentDependency, pCurrentVertex) {
    const lSearchStart = this.#searchStart;
    const lEnteredAt = this.#clock;
    const lTargets = pCurrentVertex.targets;
    const lEdges = pCurrentVertex.edges;

    for (let lIndex = 0; lIndex < lTargets.length; lIndex++) {
      if (lTargets[lIndex] === pInitialVertex) {
        return pInitialVertex === pCurrentVertex
          ? [this.#geldEdge(lEdges[lIndex])]
          : [
              this.#geldEdge(pCurrentDependency),
              this.#geldEdge(lEdges[lIndex]),
            ];
      }
    }

    for (let lIndex = 0; lIndex < lTargets.length; lIndex++) {
      const lTarget = lTargets[lIndex];

      if (lTarget.visitedAt <= lSearchStart || lTarget.visitedAt > lEnteredAt) {
        if (lTarget.visitedAt <= lSearchStart) {
          this.#clock += 1;
          lTarget.visitedAt = this.#clock;
        }
        const lCycle = this.#getCycle(pInitialVertex, lEdges[lIndex], lTarget);

        if (
          lCycle.length > 0 &&
          !lCycle.some((pSome) => pSome.name === pCurrentDependency.name)
        ) {
          /** @type {Array<IMiniDependency>} */
          const lResult = [];
          lResult.push(this.#geldEdge(pCurrentDependency), ...lCycle);
          return lResult;
        }
      }
    }
    return [];
  }

  /**
   * Returns the first non-zero length path from pInitialSource to pInitialSource
   * Returns the empty array if there is no such path
   *
   * @param {string} pInitialSource The 'source' attribute of the node to be tested
   *                                (source uniquely identifying a node)
   * @param {string} pCurrentSource The 'source' attribute of the 'to' node to
   *                                be traversed
   * @returns {Array<IMiniDependency>}   see description above
   */
  getCycle(pInitialSource, pCurrentSource) {
    const lCycleComponents = this.#getCycleComponents();
    const lCycleComponent = lCycleComponents.get(pInitialSource);

    // no cycle can contain the dependency unless both ends are in the same
    // strongly connected component
    if (
      lCycleComponent === undefined ||
      lCycleComponent !== lCycleComponents.get(pCurrentSource)
    ) {
      return [];
    }
    /** @type {IVertex} */
    const lInitialNode = this.#indexedGraph.get(pInitialSource);
    const lCurrentDependency = lInitialNode.dependencies.find(
      (pDependency) => pDependency.name === pCurrentSource,
    );

    if (!lCurrentDependency) {
      return [];
    }
    const lCycleVertices = this.#getCycleVertices();

    this.#searchStart = this.#clock;
    return this.#getCycle(
      lCycleVertices.get(pInitialSource),
      lCurrentDependency,
      lCycleVertices.get(pCurrentSource),
    );
  }
}
