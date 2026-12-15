import enhancedResolve from "enhanced-resolve";
import { stripQueryParameters } from "../helpers.mjs";
import pathToPosix from "#utl/path-to-posix.mjs";

/** @import {IResolveOptions} from "../../../types/resolve-options.mjs" */

/** @type {Map<string, enhancedResolve.Resolver>} */
const gResolvers = new Map();
/** @type {Set<string>} */
const gInitialized = new Set();
/** @type {Map<string, Map<string, string | null>>} */
const gResolutionCache = new Map();
const UNRESOLVED_ERROR = Object.freeze(new Error("Can't resolve"));

/**
 * Initializes a resolver for the given caching context if not already done
 *
 * @param {IResolveOptions} pEHResolveOptions Options to pass to enhanced resolve
 * @param {string} pCachingContext - caching
 *
 * @returns {void}
 */
function init(pEHResolveOptions, pCachingContext) {
  if (!gInitialized.has(pCachingContext) || pEHResolveOptions.bustTheCache) {
    // assuming the cached file system here
    pEHResolveOptions.fileSystem.purge();
    gResolvers.set(
      pCachingContext,
      enhancedResolve.ResolverFactory.createResolver(pEHResolveOptions),
    );
    gResolutionCache.set(pCachingContext, new Map());
    gInitialized.add(pCachingContext);
  }
}

/**
 * Resolves the given module to a path to a file on disk.
 *
 * @param {string} pModuleName The module name to resolve (e.g. 'slodash', './myModule')
 * @param {string} pFileDirectory The directory from which to resolve the module
 * @param {IResolveOptions} pResolveOptions Options to pass to enhanced resolve
 * @param {string} pCachingContext - caching
 *
 * @returns {string} path to the resolved file on disk
 */
export function resolve(
  pModuleName,
  pFileDirectory,
  pResolveOptions,
  pCachingContext = "cruise",
) {
  init(pResolveOptions, pCachingContext);

  const lDir = pathToPosix(pFileDirectory);
  const lContextCache = gResolutionCache.get(pCachingContext);
  const lCacheKey = `${lDir}\0${pModuleName}`;
  const lCached = lContextCache.get(lCacheKey);

  if (lCached !== undefined) {
    if (lCached === null) {
      throw UNRESOLVED_ERROR;
    }
    return lCached;
  }

  try {
    const lResolved = stripQueryParameters(
      gResolvers.get(pCachingContext).resolveSync(
        {},
        // lookupStartPath
        lDir,
        // request
        pModuleName,
      ),
    );
    lContextCache.set(lCacheKey, lResolved);
    return lResolved;
  } catch (pError) {
    lContextCache.set(lCacheKey, null);
    throw pError;
  }
}

export function clearCache() {
  gInitialized.clear();
  gResolvers.clear();
  gResolutionCache.clear();
}
