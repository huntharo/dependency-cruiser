/* eslint-disable no-inline-comments */
import preProcess from "./svelte-preprocess.mjs";
import tryRequire from "#utl/try-require.cjs";
import meta from "#meta.cjs";

const SVELTE_NATIVE_TS_MAJOR_VERSION = 5;

let gSvelte = null;

function getSvelte() {
  if (gSvelte === null) {
    gSvelte = tryRequire("svelte/compiler", meta.supportedTranspilers.svelte);
  }
  return gSvelte;
}

function getTranspiler(pTranspilerWrapper) {
  return (pSource, _pFileName, pTranspilerOptions) => {
    const lSvelte = getSvelte();
    /* c8 ignore next */
    const lMajorVersion = lSvelte.VERSION
      ? Number(lSvelte.VERSION.split(".")[0])
      : 0;
    // svelte 5 natively supports typescript directly, without
    // the need for preprocessing.
    const lPreProcessedSource =
      lMajorVersion < SVELTE_NATIVE_TS_MAJOR_VERSION
        ? /* c8 ignore next */
          preProcess(pSource, pTranspilerWrapper, pTranspilerOptions)
        : pSource;
    return compileWithAsyncFallback(lSvelte.compile, lPreProcessedSource);
  };
}

/**
 * svelte >= 5.36 compiles `await` at a component's top level, in $derived and
 * in markup only when the `experimental.async` compiler option is set (svelte 6
 * makes async the default and drops the option). Compile without it first, so
 * the output of every other component stays exactly what it was, and retry
 * with the option only when svelte reports the `experimental_async` error.
 *
 * @param {Function} pCompile
 * @param {string} pSource
 * @returns {string}
 */
function compileWithAsyncFallback(pCompile, pSource) {
  try {
    // in svelte 5 one must provide the second argument
    // lest it throws because it's accessing a property
    // in it. In svelte 4 (which also takes compiler
    // options there) this isn't necessary.
    return pCompile(pSource, {}).js.code;
  } catch (pError) {
    if (pError?.code === "experimental_async") {
      return pCompile(pSource, { experimental: { async: true } }).js.code;
    }
    throw pError;
  }
}

export default function svelteWrap(pTranspilerWrapper) {
  return {
    isAvailable: () => Boolean(getSvelte()?.compile),
    transpile: getTranspiler(pTranspilerWrapper),
  };
}
