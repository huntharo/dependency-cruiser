import tryImport from "#utl/try-import.mjs";
import meta from "#meta.cjs";

/*
 * coffeescript's npm repo was renamed from coffee-script to coffeescript
 * which means that we can encounter both in the wild (at least for a while)
 * As long as that is happening: first try coffeescript, then coffee-script.
 *
 * Loading coffeescript sets `Error.stackTraceLimit = 2e308` (Infinity) in
 * coffeescript/lib/coffeescript/nodes.js. Leaving that global mutation in
 * place makes every speculative ENOENT/EINVAL Error thrown inside deep
 * recursive extraction capture the entire DFS call stack, causing severe time
 * and memory regressions (see #988). Save and restore Error.stackTraceLimit
 * around loading the compiler.
 */
async function getCoffeeScriptModule() {
  const lPreviousStackTraceLimit = Error.stackTraceLimit;

  try {
    let lReturnValue = await tryImport(
      "coffeescript",
      meta.supportedTranspilers.coffeescript,
    );

    /* c8 ignore start */
    if (lReturnValue === false) {
      lReturnValue = await tryImport(
        "coffee-script",
        meta.supportedTranspilers["coffee-script"],
      );
    }
    /* c8 ignore stop */
    return lReturnValue;
  } finally {
    Error.stackTraceLimit = lPreviousStackTraceLimit;
  }
}

const coffeeScript = await getCoffeeScriptModule();

export default function coffeeScriptWrap(pLiterate) {
  return {
    isAvailable: () => coffeeScript !== false,

    version: () => `coffeescript@${coffeeScript.VERSION}`,

    transpile: (pSource) => {
      const lOptions = pLiterate ? { literate: true } : {};

      return coffeeScript.compile(pSource, lOptions);
    },
  };
}
