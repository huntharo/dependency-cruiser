/* oxlint-disable no-bitwise */
import { sep } from "node:path";

const IS_CASE_INSENSITIVE =
  process.platform === "darwin" || process.platform === "win32";

const KIND_FILE = 1;
const KIND_DIR = 2;
const KIND_SYMLINK = 3;
const KIND_OTHER = 4;

const MAX_CACHED_FILE_BYTES = 65536;
const MIN_BLOOM_WORDS = 4;
const BITS_PER_WORD = 32;
const BITS_PER_ENTRY = 16;

// Singleton frozen stat objects avoid allocating fs.Stats on every hit
const FILE_STAT = Object.freeze({
  isFile: () => true,
  isDirectory: () => false,
  isSymbolicLink: () => false,
});

const DIR_STAT = Object.freeze({
  isFile: () => false,
  isDirectory: () => true,
  isSymbolicLink: () => false,
});

// Singleton frozen errors avoid capturing V8 stack traces on speculative misses
const ENOENT_ERROR = Object.freeze(
  Object.assign(new Error("ENOENT"), { code: "ENOENT" }),
);
const EINVAL_ERROR = Object.freeze(
  Object.assign(new Error("EINVAL"), { code: "EINVAL" }),
);

/**
 * Compute two 32-bit hashes of an ASCII-lowercased string without allocating.
 *
 * @param {string} pStr
 * @returns {[number, number]}
 */
function hashLowerPair(pStr) {
  let lH1 = 0x811c9dc5;
  let lH2 = 0x9e3779b9;

  for (let lIndex = 0; lIndex < pStr.length; lIndex++) {
    let lCode = pStr.charCodeAt(lIndex);
    if (lCode >= 65 && lCode <= 90) {
      lCode |= 32;
    }
    lH1 = Math.imul(lH1 ^ lCode, 0x01000193);
    lH2 = Math.imul(lH2 ^ (lCode + lIndex), 0x85ebca6b);
  }
  lH1 ^= lH1 >>> 16;
  lH2 ^= lH2 >>> 16;
  return [lH1 >>> 0, lH2 >>> 0];
}

/**
 * Compact 2-probe Bloom filter over lowercase directory entry names.
 *
 * @param {Map<string, number>} pEntries
 * @returns {Uint32Array}
 */
export function buildLowerBloom(pEntries) {
  let lWords = MIN_BLOOM_WORDS;
  const lTargetBits = pEntries.size * BITS_PER_ENTRY;

  while (lWords * BITS_PER_WORD < lTargetBits) {
    lWords <<= 1;
  }
  const lBits = new Uint32Array(lWords);
  const lMask = (lWords << 5) - 1;

  for (const lName of pEntries.keys()) {
    const [lH1, lH2] = hashLowerPair(lName);
    const lB1 = lH1 & lMask;
    const lB2 = lH2 & lMask;
    lBits[lB1 >>> 5] |= 1 << (lB1 & 31);
    lBits[lB2 >>> 5] |= 1 << (lB2 & 31);
  }
  return lBits;
}

/**
 * @param {Uint32Array} pBits
 * @param {string} pName
 * @returns {boolean}
 */
export function testLowerBloom(pBits, pName) {
  const lMask = (pBits.length << 5) - 1;
  const [lH1, lH2] = hashLowerPair(pName);
  const lB1 = lH1 & lMask;
  if ((pBits[lB1 >>> 5] & (1 << (lB1 & 31))) === 0) {
    return false;
  }
  const lB2 = lH2 & lMask;
  return (pBits[lB2 >>> 5] & (1 << (lB2 & 31))) !== 0;
}

/**
 * Split a normalized path into [dir, base] without allocating through node:path.
 * Returns null for root paths (e.g. "/" or "C:\").
 *
 * @param {string} pPath
 * @returns {[string, string] | null}
 */
function splitDirBase(pPath) {
  let lEnd = pPath.length;
  // Strip trailing separator except for root ("/" or "C:\")
  /* c8 ignore start */
  while (lEnd > 1 && (pPath[lEnd - 1] === "/" || pPath[lEnd - 1] === sep)) {
    if (sep === "\\" && lEnd === 3 && pPath[1] === ":") {
      break;
    }
    lEnd--;
  }
  const lSlash =
    sep === "/"
      ? pPath.lastIndexOf("/", lEnd - 1)
      : Math.max(
          pPath.lastIndexOf("/", lEnd - 1),
          pPath.lastIndexOf("\\", lEnd - 1),
        );
  /* c8 ignore stop */

  if (lSlash < 0 || (lSlash === 0 && lEnd === 1)) {
    return null;
  }
  const lBase = pPath.slice(lSlash + 1, lEnd);
  const lDir = lSlash === 0 ? "/" : pPath.slice(0, lSlash);
  return [lDir, lBase];
}

function classifyDirent(pDirent) {
  if (pDirent.isSymbolicLink()) {
    return KIND_SYMLINK;
  }
  if (pDirent.isFile()) {
    return KIND_FILE;
  }
  if (pDirent.isDirectory()) {
    return KIND_DIR;
  }
  return KIND_OTHER;
}

/**
 * Lightweight, Bloom-filtered lazy directory filesystem cache for enhanced-resolve.
 *
 * Unlike CachedInputFileSystem, this:
 * - indexes each visited directory once via readdirSync({ withFileTypes: true }),
 *   turning speculative extension/manifest/symlink probes into O(1) in-memory checks
 * - never stores per-miss Error objects with V8 stack traces (preventing hundreds
 *   of MiB of live heap retention on large monorepos)
 * - uses a compact 2-probe lowercase Bloom filter on case-insensitive filesystems
 *   so genuine misses avoid both syscalls and lowercase string allocations.
 */
export default class WorkspaceCachedFileSystem {
  /** @type {Map<string, { entries: Map<string, number>, bloom: Uint32Array | null } | null>} */
  #dirs = new Map();
  /** @type {Map<string, any>} */
  #fallbackStats = new Map();
  /** @type {Map<string, string | null>} */
  #readlinks = new Map();
  /** @type {Map<string, any>} */
  #readJson = new Map();
  /** @type {Map<string, Buffer>} */
  #readFile = new Map();
  /** @type {Map<string, string | null>} */
  #realpaths = new Map();
  #fs;
  #caseInsensitive;

  /**
   * @param {any} pFs
   * @param {{ caseInsensitive?: boolean }} [pOptions]
   */
  constructor(pFs, pOptions = {}) {
    this.#fs = pFs;
    this.#caseInsensitive = pOptions.caseInsensitive ?? IS_CASE_INSENSITIVE;
  }

  purge() {
    this.#dirs.clear();
    this.#fallbackStats.clear();
    this.#readlinks.clear();
    this.#readJson.clear();
    this.#readFile.clear();
    this.#realpaths.clear();
  }

  #canSkipDirReadFromParent(pDir) {
    const lSplit = splitDirBase(pDir);
    if (!lSplit) {
      return false;
    }
    const [lParent, lBase] = lSplit;
    const lParentRec = this.#dirs.get(lParent);
    if (lParentRec === undefined) {
      return false;
    }
    if (lParentRec === null) {
      return true;
    }
    const lParentKind = lParentRec.entries.get(lBase);
    if (lParentKind === KIND_FILE) {
      return true;
    }
    return (
      lParentKind === undefined &&
      (!this.#caseInsensitive ||
        !lParentRec.bloom ||
        !testLowerBloom(lParentRec.bloom, lBase))
    );
  }

  #getDirRecord(pDir) {
    const lCached = this.#dirs.get(pDir);
    if (lCached !== undefined) {
      return lCached;
    }
    if (this.#canSkipDirReadFromParent(pDir)) {
      this.#dirs.set(pDir, null);
      return null;
    }

    let lDirents;
    try {
      lDirents = this.#fs.readdirSync(pDir, { withFileTypes: true });
    } catch {
      this.#dirs.set(pDir, null);
      return null;
    }

    const lEntries = new Map();
    for (let lIndex = 0; lIndex < lDirents.length; lIndex++) {
      const lDirent = lDirents[lIndex];
      lEntries.set(lDirent.name, classifyDirent(lDirent));
    }
    const lRecord = {
      entries: lEntries,
      bloom:
        this.#caseInsensitive && lEntries.size > 0
          ? buildLowerBloom(lEntries)
          : null,
    };
    this.#dirs.set(pDir, lRecord);
    return lRecord;
  }

  #fallbackStat(pPath) {
    if (this.#fallbackStats.has(pPath)) {
      const lCached = this.#fallbackStats.get(pPath);
      if (!lCached) {
        throw ENOENT_ERROR;
      }
      return lCached;
    }
    const lStat = this.#fs.statSync(pPath, { throwIfNoEntry: false });
    if (!lStat) {
      this.#fallbackStats.set(pPath, null);
      throw ENOENT_ERROR;
    }
    const lCompact = lStat.isFile()
      ? FILE_STAT
      : lStat.isDirectory()
        ? DIR_STAT
        : lStat;
    this.#fallbackStats.set(pPath, lCompact);
    return lCompact;
  }

  statSync(pPath, pOptions) {
    if (pOptions) {
      return this.#fs.statSync(pPath, pOptions);
    }
    const lPath = typeof pPath === "string" ? pPath : pPath.toString();
    const lSplit = splitDirBase(lPath);
    if (!lSplit) {
      return this.#fallbackStat(lPath);
    }
    const [lDir, lBase] = lSplit;
    const lDirRec = this.#getDirRecord(lDir);
    if (lDirRec === null) {
      throw ENOENT_ERROR;
    }
    const lKind = lDirRec.entries.get(lBase);
    if (lKind === KIND_FILE) {
      return FILE_STAT;
    }
    if (lKind === KIND_DIR) {
      return DIR_STAT;
    }
    if (lKind === KIND_SYMLINK || lKind === KIND_OTHER) {
      return this.#fallbackStat(lPath);
    }
    if (
      this.#caseInsensitive &&
      lDirRec.bloom &&
      testLowerBloom(lDirRec.bloom, lBase)
    ) {
      return this.#fallbackStat(lPath);
    }
    throw ENOENT_ERROR;
  }

  #isDefinitelyNotSymlink(pPath) {
    const lSplit = splitDirBase(pPath);
    if (!lSplit) {
      return false;
    }
    const [lDir, lBase] = lSplit;
    const lDirRec = this.#getDirRecord(lDir);
    if (lDirRec === null) {
      throw ENOENT_ERROR;
    }
    const lKind = lDirRec.entries.get(lBase);
    if (lKind === KIND_FILE || lKind === KIND_DIR) {
      return true;
    }
    if (
      lKind === undefined &&
      (!this.#caseInsensitive ||
        !lDirRec.bloom ||
        !testLowerBloom(lDirRec.bloom, lBase))
    ) {
      throw ENOENT_ERROR;
    }
    return false;
  }

  readlinkSync(pPath, pOptions) {
    if (pOptions) {
      return this.#fs.readlinkSync(pPath, pOptions);
    }
    const lPath = typeof pPath === "string" ? pPath : pPath.toString();
    if (this.#isDefinitelyNotSymlink(lPath)) {
      throw EINVAL_ERROR;
    }
    if (this.#readlinks.has(lPath)) {
      const lTarget = this.#readlinks.get(lPath);
      if (lTarget === null) {
        throw EINVAL_ERROR;
      }
      return lTarget;
    }
    try {
      const lTarget = this.#fs.readlinkSync(lPath);
      this.#readlinks.set(lPath, lTarget);
      return lTarget;
    } catch (pError) {
      this.#readlinks.set(lPath, null);
      throw pError.code === "EINVAL" ? EINVAL_ERROR : pError;
    }
  }

  readFileSync(pPath, pOptions) {
    if (pOptions) {
      return this.#fs.readFileSync(pPath, pOptions);
    }
    const lPath = typeof pPath === "string" ? pPath : pPath.toString();
    const lCached = this.#readFile.get(lPath);
    if (lCached !== undefined) {
      return lCached;
    }
    this.statSync(lPath);
    const lBuffer = this.#fs.readFileSync(lPath);
    if (lBuffer.length <= MAX_CACHED_FILE_BYTES) {
      this.#readFile.set(lPath, lBuffer);
    }
    return lBuffer;
  }

  readJsonSync(pPath) {
    const lPath = typeof pPath === "string" ? pPath : pPath.toString();
    if (this.#readJson.has(lPath)) {
      const lCached = this.#readJson.get(lPath);
      if (lCached instanceof Error) {
        throw lCached;
      }
      return lCached;
    }
    this.statSync(lPath);
    try {
      const lParsed = JSON.parse(this.#fs.readFileSync(lPath, "utf8"));
      this.#readJson.set(lPath, lParsed);
      return lParsed;
    } catch (pError) {
      this.#readJson.set(lPath, pError);
      throw pError;
    }
  }

  readdirSync(pPath, pOptions) {
    if (pOptions) {
      return this.#fs.readdirSync(pPath, pOptions);
    }
    const lPath = typeof pPath === "string" ? pPath : pPath.toString();
    const lDirRec = this.#getDirRecord(lPath);
    if (lDirRec === null) {
      throw ENOENT_ERROR;
    }
    return Array.from(lDirRec.entries.keys());
  }

  realpathSync(pPath, pOptions) {
    if (pOptions) {
      return this.#fs.realpathSync(pPath, pOptions);
    }
    const lPath = typeof pPath === "string" ? pPath : pPath.toString();
    if (this.#realpaths.has(lPath)) {
      const lCached = this.#realpaths.get(lPath);
      if (lCached === null) {
        throw ENOENT_ERROR;
      }
      return lCached;
    }
    try {
      const lReal = this.#fs.realpathSync(lPath);
      this.#realpaths.set(lPath, lReal);
      return lReal;
    } catch {
      this.#realpaths.set(lPath, null);
      throw ENOENT_ERROR;
    }
  }
}
