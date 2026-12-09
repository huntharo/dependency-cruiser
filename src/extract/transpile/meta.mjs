/* eslint security/detect-object-injection : 0*/
import { getAvailableVersion } from "./try-import-available.mjs";
import meta from "#meta.cjs";

/**
 * @import { IAvailableTranspiler } from "../../../types/dependency-cruiser.mjs";
 */

const FIRST_NATIVE_TYPESCRIPT_MAJOR_VERSION = 7;

function getCoffeeVersion() {
  return (
    getAvailableVersion(
      "coffeescript",
      meta.supportedTranspilers.coffeescript,
      /* c8 ignore start */
    ) ||
    // fallback for ancient versions of the coffeescript compilers
    getAvailableVersion(
      "coffee-script",
      meta.supportedTranspilers["coffee-script"],
    )
    /* c8 ignore stop */
  );
}

async function getTypeScriptVersion() {
  const lVersion = getAvailableVersion(
    "typescript",
    meta.supportedTranspilers.typescript,
  );
  /* c8 ignore start */
  if (
    lVersion &&
    Number.parseInt(lVersion, 10) >= FIRST_NATIVE_TYPESCRIPT_MAJOR_VERSION
  ) {
    // For typescript >=7 being installed isn't enough - the native compiler
    // binary needs to be able to run as well.
    const { default: lTypeScriptFacade } =
      await import("#utl/typescript-facade.mjs");
    return lTypeScriptFacade !== false ? lTypeScriptFacade.version : false;
  }
  /* c8 ignore stop */
  return lVersion;
}

const COFFEE_VERSION = getCoffeeVersion();
const TYPESCRIPT_VERSION = await getTypeScriptVersion();
const VUE2_VERSION = getAvailableVersion(
  "vue-template-compiler",
  meta.supportedTranspilers["vue-template-compiler"],
);
const VUE3_VERSION = getAvailableVersion(
  "@vue/compiler-sfc",
  meta.supportedTranspilers["@vue/compiler-sfc"],
);

const TRANSPILER2VERSION = {
  javascript: `acorn@${getAvailableVersion("acorn")}`,
  babel: getAvailableVersion("@babel/core", meta.supportedTranspilers.babel),
  "coffee-script": COFFEE_VERSION,
  coffeescript: COFFEE_VERSION,
  livescript: getAvailableVersion(
    "livescript",
    meta.supportedTranspilers.livescript,
  ),
  svelte: getAvailableVersion(
    "svelte/compiler",
    meta.supportedTranspilers.svelte,
  ),
  swc: getAvailableVersion("@swc/core", meta.supportedTranspilers.swc),
  typescript: TYPESCRIPT_VERSION,
  "vue-template-compiler": VUE2_VERSION,
  "@vue/compiler-sfc": VUE3_VERSION,
};

const TRANSPILER2AVAILABLE = {
  babel: Boolean(TRANSPILER2VERSION.babel),
  javascript: true,
  "coffee-script": Boolean(COFFEE_VERSION),
  coffeescript: Boolean(COFFEE_VERSION),
  livescript: Boolean(TRANSPILER2VERSION.livescript),
  svelte: Boolean(TRANSPILER2VERSION.svelte),
  swc: Boolean(TRANSPILER2VERSION.swc),
  typescript: Boolean(TYPESCRIPT_VERSION),
  "vue-template-compiler": Boolean(VUE2_VERSION),
  "@vue/compiler-sfc": Boolean(VUE3_VERSION),
};

function getVueCurrentVersion() {
  if (VUE2_VERSION) {
    return "vue-template-compiler";
  }
  /* c8 ignore start */
  if (VUE3_VERSION) {
    return `@vue/compiler-sfc@${VUE3_VERSION}`;
  }
  return "-";
  /* c8 ignore stop */
}

const TRANSPILER2PACKAGE_PREFIX = {
  babel: "@babel/core",
  "coffee-script": "coffeescript",
  coffeescript: "coffeescript",
  livescript: "livescript",
  svelte: "svelte/compiler",
  swc: "@swc/core",
  typescript: "typescript",
};

export const EXTENSION2AVAILABLE = new Map([
  [".js", TRANSPILER2AVAILABLE.javascript],
  [".cjs", TRANSPILER2AVAILABLE.javascript],
  [".mjs", TRANSPILER2AVAILABLE.javascript],
  [".jsx", TRANSPILER2AVAILABLE.javascript],
  [".ts", TRANSPILER2AVAILABLE.typescript],
  [".tsx", TRANSPILER2AVAILABLE.typescript],
  [".d.ts", TRANSPILER2AVAILABLE.typescript],
  [".cts", TRANSPILER2AVAILABLE.typescript],
  [".d.cts", TRANSPILER2AVAILABLE.typescript],
  [".mts", TRANSPILER2AVAILABLE.typescript],
  [".d.mts", TRANSPILER2AVAILABLE.typescript],
  [
    ".vue",
    TRANSPILER2AVAILABLE["vue-template-compiler"] /* c8 ignore next */ ||
      TRANSPILER2AVAILABLE["@vue/compiler-sfc"],
  ],
  [".svelte", TRANSPILER2AVAILABLE.svelte],
  [".ls", TRANSPILER2AVAILABLE.livescript],
  [".coffee", TRANSPILER2AVAILABLE.coffeescript],
  [".litcoffee", TRANSPILER2AVAILABLE.coffeescript],
  [".coffee.md", TRANSPILER2AVAILABLE.coffeescript],
  [".csx", TRANSPILER2AVAILABLE.coffeescript],
  [".cjsx", TRANSPILER2AVAILABLE.coffeescript],
]);

const EXTENSIONS_PER_PARSER = {
  swc: new Set([
    ".js",
    ".cjs",
    ".mjs",
    ".jsx",
    ".ts",
    ".tsx",
    ".d.ts",
    ".cts",
    ".d.cts",
    ".mts",
    ".d.mts",
  ]),
  // tsc: [".js", ".cjs", ".mjs", ".jsx", ".ts", ".tsx", ".d.ts"],
  // acorn: [".js", ".cjs", ".mjs", ".jsx"],
};

function extensionIsAvailable(pExtension) {
  return (
    EXTENSION2AVAILABLE.get(pExtension) ||
    // should eventually also check whether swc is enabled as a parser?
    (TRANSPILER2AVAILABLE.swc && EXTENSIONS_PER_PARSER.swc.has(pExtension))
  );
}

/**
 * all supported extensions and whether or not it is supported
 * in the current environment
 *
 * @type {IAvailableExtension[]}
 */
export const allExtensions = Array.from(EXTENSION2AVAILABLE.keys()).map(
  (pExtension) => ({
    extension: pExtension,
    available: extensionIsAvailable(pExtension),
  }),
);

function getCurrentVersion(pTranspiler) {
  if (pTranspiler === "javascript") {
    return TRANSPILER2VERSION.javascript;
  }
  if (
    pTranspiler === "vue-template-compiler" ||
    pTranspiler === "@vue/compiler-sfc"
  ) {
    return getVueCurrentVersion();
  }
  const lVersion = TRANSPILER2VERSION[pTranspiler];
  return lVersion
    ? `${TRANSPILER2PACKAGE_PREFIX[pTranspiler]}@${lVersion}`
    : "-";
}

/**
 * an array of extensions that are 'scannable' (have a valid transpiler
 * available for) in the current environment.
 *
 * @type {string[]}
 */
export const scannableExtensions = Array.from(
  EXTENSION2AVAILABLE.keys(),
).filter(extensionIsAvailable);

/**
 * returns an array of supported transpilers, with for each transpiler:
 * - the version (range) supported
 * - whether or not it is available in the current environment
 *
 * @returns {IAvailableTranspiler[]} an array of supported transpilers
 */
export function getAvailableTranspilers() {
  return ["javascript"]
    .concat(Object.keys(meta.supportedTranspilers))
    .map((pTranspiler) => ({
      name: pTranspiler,
      version: meta.supportedTranspilers[pTranspiler] || "*",
      available: TRANSPILER2AVAILABLE[pTranspiler],
      currentVersion: getCurrentVersion(pTranspiler),
    }));
}
