/* oxlint-disable no-bitwise */
import { deepEqual, equal } from "node:assert/strict";
import IndexedModuleGraph from "#graph-utl/indexed-module-graph.mjs";
import findCycleComponents from "#graph-utl/find-cycle-components.mjs";
import ModuleGraphWithDependencySet from "#graph-utl/module-graph-with-dependency-set.mjs";
import deriveReachables from "#analyze/derive/reachable.mjs";

function makePrng(pSeed) {
  let lState = pSeed;
  return () => {
    lState = (lState * 1664525 + 1013904223) >>> 0;
    return lState;
  };
}

function oracleReachablePairs(pModules) {
  const lAdj = new Map(
    pModules.map((pMod) => [
      pMod.source,
      pMod.dependencies.map((pDep) => pDep.resolved),
    ]),
  );
  const lReach = new Map();
  for (const lMod of pModules) {
    const lVisited = new Set();
    const lQueue = [];
    for (const lNext of lAdj.get(lMod.source)) {
      if (lAdj.has(lNext) && !lVisited.has(lNext)) {
        lVisited.add(lNext);
        lQueue.push(lNext);
      }
    }
    while (lQueue.length > 0) {
      const lCur = lQueue.shift();
      for (const lNext of lAdj.get(lCur)) {
        if (lAdj.has(lNext) && !lVisited.has(lNext)) {
          lVisited.add(lNext);
          lQueue.push(lNext);
        }
      }
    }
    lReach.set(lMod.source, lVisited);
  }
  return lReach;
}

function generateRandomGraph(pRand) {
  const lCount = 4 + (pRand() % 28);
  const lModules = [];
  const lAdjMap = new Map();

  for (let lNode = 0; lNode < lCount; lNode++) {
    const lSource = `pkg-${lNode % 3}/mod-${lNode}.ts`;
    const lDegree = pRand() % 5;
    const lDeps = [];
    const lTargets = [];
    for (let lEdge = 0; lEdge < lDegree; lEdge++) {
      const lTargetIdx = pRand() % (lCount + 2);
      const lResolved =
        lTargetIdx < lCount
          ? `pkg-${lTargetIdx % 3}/mod-${lTargetIdx}.ts`
          : `external/missing-${lTargetIdx}.ts`;
      lDeps.push({ resolved: lResolved, dependencyTypes: ["local"] });
      lTargets.push(lResolved);
    }
    lModules.push({ source: lSource, dependencies: lDeps });
    lAdjMap.set(lSource, lTargets);
  }
  return { modules: lModules, adjMap: lAdjMap };
}

function assertCyclesMatch(pModules, pAdjMap, pOracleReach) {
  const lIndexed = new IndexedModuleGraph(pModules);
  const lCycleComps = findCycleComponents(pAdjMap);

  for (const lMod of pModules) {
    equal(
      lCycleComps.has(lMod.source),
      pOracleReach.get(lMod.source).has(lMod.source),
    );
    for (const lDep of lMod.dependencies) {
      const lInCycle =
        pOracleReach.has(lDep.resolved) &&
        pOracleReach.get(lDep.resolved).has(lMod.source);
      const lFound = lIndexed.getCycle(lMod.source, lDep.resolved);
      if (!lInCycle) {
        equal(lFound.length, 0);
      } else if (lFound.length > 0) {
        equal(lFound[0].name, lDep.resolved);
        equal(lFound.at(-1).name, lMod.source);
      }
    }
  }
}

function assertDependentsMatch(pModules) {
  const lDepSet = new ModuleGraphWithDependencySet(pModules);
  for (const lMod of pModules) {
    const lExpected = pModules
      .filter((pM) => pM.dependencies.some((pD) => pD.resolved === lMod.source))
      .map((pM) => pM.source);
    deepEqual(lDepSet.getDependents(lMod), lExpected);
    equal(lDepSet.moduleHasDependents(lMod), lExpected.length > 0);
  }
}

function assertReachablesMatch(pModules, pOracleReach, pTrial) {
  const lRuleSet = {
    forbidden: [
      {
        name: "r-true",
        severity: "error",
        from: { path: "^pkg-0/" },
        to: { path: "^pkg-2/", reachable: true },
      },
      {
        name: "r-false",
        severity: "error",
        from: { path: "^pkg-1/" },
        to: { path: "^pkg-2/", reachable: false },
      },
      {
        name: "r-group",
        severity: "error",
        from: { path: "^(pkg-[0-2])/" },
        to: { path: "^$1/", reachable: false },
      },
    ],
  };
  const lDerived = deriveReachables(pModules, lRuleSet);
  if (pTrial === 0) {
    deriveReachables(lDerived, {
      forbidden: [
        {
          name: "r-group-reaches",
          severity: "error",
          from: { path: "^(pkg-[0-2])/" },
          to: { path: "^$1/", reachable: true },
        },
      ],
    });
  }

  const lHasPkg1 = pModules.some((pF) => pF.source.startsWith("pkg-1/"));
  for (const lMod of lDerived) {
    if (lMod.source.startsWith("pkg-0/")) {
      const lExpectedTargets = pModules
        .filter(
          (pT) =>
            pT.source.startsWith("pkg-2/") &&
            pOracleReach.get(lMod.source).has(pT.source),
        )
        .map((pT) => pT.source);
      const lActualTargets =
        lMod.reaches
          ?.find((pR) => pR.asDefinedInRule === "r-true")
          ?.modules.map((pM) => pM.source) ?? [];
      deepEqual(lActualTargets, lExpectedTargets);
    }
    if (lHasPkg1 && lMod.source.startsWith("pkg-2/")) {
      const lExpectedReach = pModules.some(
        (pF) =>
          pF.source.startsWith("pkg-1/") &&
          pF.source !== lMod.source &&
          pOracleReach.get(pF.source).has(lMod.source),
      );
      const lReachEntry = lMod.reachable?.find(
        (pR) => pR.asDefinedInRule === "r-false",
      );
      equal(lReachEntry?.value, lExpectedReach);
    }
  }
}

describe("[U] graph-utl/csr-graph-parity (randomized MBT oracle)", () => {
  it("matches textbook reachability, SCC cycle membership, and dependents across 80 random directed graphs", () => {
    const lRand = makePrng(20261209);

    for (let lTrial = 0; lTrial < 80; lTrial++) {
      const { modules, adjMap } = generateRandomGraph(lRand);
      const lOracleReach = oracleReachablePairs(modules);
      assertCyclesMatch(modules, adjMap, lOracleReach);
      assertDependentsMatch(modules);
      assertReachablesMatch(modules, lOracleReach, lTrial);
    }
  });
});
