import { join } from "node:path";
import { simple as walk_simple, base as walk_base } from "acorn-walk";
import { getES6Visitors } from "./extract-es6-deps.mjs";
import { getCommonJSVisitors } from "./extract-cjs-deps.mjs";
import { getAMDVisitors } from "./extract-amd-deps.mjs";
import { getASTCached } from "./parse.mjs";
import extractStats from "./extract-stats.mjs";

export function extract(
  {
    baseDir,
    moduleSystems,
    exoticRequireStrings,
    detectProcessBuiltinModuleCalls,
  },
  pFileName,
  pTranspileOptions,
) {
  const lDependencies = [];
  const lAST = getASTCached(join(baseDir, pFileName), pTranspileOptions);
  const lVisitors = {};

  if (moduleSystems.includes("cjs")) {
    Object.assign(
      lVisitors,
      getCommonJSVisitors(
        lDependencies,
        "cjs",
        exoticRequireStrings,
        detectProcessBuiltinModuleCalls,
      ),
    );
  }
  if (moduleSystems.includes("es6")) {
    Object.assign(lVisitors, getES6Visitors(lDependencies));
  }
  if (moduleSystems.includes("amd")) {
    Object.assign(
      lVisitors,
      getAMDVisitors(lDependencies, exoticRequireStrings),
    );
  }

  walk_simple(lAST, lVisitors, walk_base);

  return lDependencies;
}

export function getStats({ baseDir }, pFileName, pTranspileOptions) {
  const lAST = getASTCached(join(baseDir, pFileName), pTranspileOptions);
  return extractStats(lAST);
}
