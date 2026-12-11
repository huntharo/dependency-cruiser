import tryRequire from "#utl/try-require.cjs";
import meta from "#meta.cjs";

let gBabel = null;

function getBabel() {
  if (gBabel === null) {
    gBabel = tryRequire("@babel/core", meta.supportedTranspilers.babel);
  }
  return gBabel;
}

export default {
  isAvailable: () => getBabel() !== false,

  transpile: (pSource, pFileName, pTranspileOptions = {}) =>
    getBabel().transformSync(pSource, {
      ...(pTranspileOptions.babelConfig || {}),
      // Some babel plugins assume a piece of source to have a filename.
      // See https://github.com/sverweij/dependency-cruiser/issues/410
      filename: pFileName,
    }).code,
};
