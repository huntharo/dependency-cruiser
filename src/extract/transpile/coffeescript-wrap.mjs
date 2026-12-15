import tryRequire from "#utl/try-require.cjs";
import meta from "#meta.cjs";

let gCoffeeScript = null;

/*
 * coffeescript's npm repo was renamed from coffee-script to coffeescript
 * which means that we can encounter both in the wild (at least for a while)
 * As long as that is happening: first try coffeescript, then coffee-script.
 */
function getCoffeeScript() {
  if (gCoffeeScript === null) {
    gCoffeeScript = tryRequire(
      "coffeescript",
      meta.supportedTranspilers.coffeescript,
    );

    /* c8 ignore start */
    if (gCoffeeScript === false) {
      gCoffeeScript = tryRequire(
        "coffee-script",
        meta.supportedTranspilers["coffee-script"],
      );
    }
    /* c8 ignore stop */
  }
  return gCoffeeScript;
}

export default function coffeeScriptWrap(pLiterate) {
  return {
    isAvailable: () => getCoffeeScript() !== false,

    transpile: (pSource) => {
      const lOptions = pLiterate ? { literate: true } : {};

      return getCoffeeScript().compile(pSource, lOptions);
    },
  };
}
