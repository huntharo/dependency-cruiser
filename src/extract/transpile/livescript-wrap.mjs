import tryRequire from "#utl/try-require.cjs";
import meta from "#meta.cjs";

let gLivescript = null;

function getLivescript() {
  if (gLivescript === null) {
    gLivescript = tryRequire(
      "livescript",
      meta.supportedTranspilers.livescript,
    );
  }
  return gLivescript;
}

/* c8 ignore start */
export default {
  isAvailable: () => getLivescript() !== false,

  transpile: (pSource) => getLivescript().compile(pSource),
};
/* c8 ignore stop */
