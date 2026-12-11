export default class ModuleGraphWithDependencySet {
  /** @type {Map<string, string[]>} */
  #dependentsByTarget;

  /**
   * Creates a module graph optimized for querying dependents without allocating
   * a per-module Set for target deduplication.
   *
   * @class
   * @param {import("../../types/dependency-cruiser.mjs").IModule[]} pModules
   */
  constructor(pModules) {
    /** @type {Map<string, number>} */
    const lTargetToId = new Map();
    /** @type {string[][]} */
    const lDependentsById = [];
    /** @type {number[]} */
    const lLastSeenBySource = [];
    this.#dependentsByTarget = new Map();

    for (let lSourceIdx = 0; lSourceIdx < pModules.length; lSourceIdx++) {
      const lModule = pModules[lSourceIdx];
      const lSourceName = lModule.source;
      const lDeps = lModule.dependencies;

      for (let lDepIdx = 0; lDepIdx < lDeps.length; lDepIdx++) {
        const lTarget = lDeps[lDepIdx].resolved;
        let lTargetId = lTargetToId.get(lTarget);

        if (lTargetId === undefined) {
          lTargetId = lDependentsById.length;
          lTargetToId.set(lTarget, lTargetId);
          const lList = [lSourceName];
          lDependentsById.push(lList);
          this.#dependentsByTarget.set(lTarget, lList);
          lLastSeenBySource.push(lSourceIdx);
        } else if (lLastSeenBySource[lTargetId] !== lSourceIdx) {
          lLastSeenBySource[lTargetId] = lSourceIdx;
          lDependentsById[lTargetId].push(lSourceName);
        }
      }
    }
  }

  /**
   * Returns true if the given module has dependents in the graph, false otherwise
   *
   * @param {import("../../types/dependency-cruiser.mjs").IModule} pModule
   * @returns {boolean}
   */
  moduleHasDependents(pModule) {
    return this.#dependentsByTarget.has(pModule.source);
  }

  /**
   * Returns an array of module source paths that depend on the given module
   *
   * @param {import("../../types/dependency-cruiser.mjs").IModule} pModule
   * @returns {Array<string>}
   */
  getDependents(pModule) {
    return (this.#dependentsByTarget.get(pModule.source) ?? []).slice();
  }
}
