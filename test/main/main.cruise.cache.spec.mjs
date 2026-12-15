import { deepEqual, notDeepStrictEqual } from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validate as validateCruiseResult } from "#schema/cruise-result.validate.mjs";
import Cache from "#cache/cache.mjs";
import cruise from "#main/cruise.mjs";

const CACHE_FOLDER =
  "test/main/__mocks__/cache/node_modules/.cache/dependency-cruiser";

describe("[E] main.cruise - cache", () => {
  beforeEach("clean the cache", () => {
    rmSync(CACHE_FOLDER, { force: true, recursive: true });
  });
  after("clean the cache", () => {
    rmSync(CACHE_FOLDER, { force: true, recursive: true });
  });

  it("refreshes cached dependencies after a same-process file edit", async () => {
    const lPreviousDirectory = process.cwd();
    const lDirectory = mkdtempSync(join(tmpdir(), "depcruise-cache-"));
    const lOptions = { cache: { folder: ".cache", strategy: "content" } };
    try {
      process.chdir(lDirectory);
      writeFileSync("entry.js", "");
      writeFileSync("target.js", "");
      await cruise(["."], lOptions);
      writeFileSync("entry.js", 'require("./target.js");');
      const { output } = await cruise(["."], lOptions);
      const lEntry = output.modules.find(({ source }) => source === "entry.js");
      deepEqual(
        lEntry.dependencies.map(({ resolved }) => resolved),
        ["target.js"],
      );
    } finally {
      process.chdir(lPreviousDirectory);
      rmSync(lDirectory, { recursive: true, force: true });
    }
  });

  it("cruising fills the cache", async () => {
    const lResult = await cruise(
      ["test/main/__mocks__/cache"],
      {
        cache: CACHE_FOLDER,
      },
      { bustTheCache: true },
      {},
    );
    const lCacheInstance = new Cache();
    const lCache = await lCacheInstance.read(CACHE_FOLDER);
    Reflect.deleteProperty(lCache, "revisionData");

    deepEqual(lResult.output, lCache);
    validateCruiseResult(lResult.output);
  });

  it("cruising twice yields the same result (minus 'revisionData')", async () => {
    const lResult = await cruise(
      ["test/main/__mocks__/cache"],
      {
        cache: CACHE_FOLDER,
      },
      { bustTheCache: true },
      {},
    );
    const lCacheInstance = new Cache();
    const lCache = await lCacheInstance.read(CACHE_FOLDER);
    Reflect.deleteProperty(lCache, "revisionData");

    deepEqual(lResult.output, lCache);

    const lResultTwo = await cruise(
      ["test/main/__mocks__/cache"],
      {
        cache: CACHE_FOLDER,
      },
      { bustTheCache: true },
      {},
    );
    Reflect.deleteProperty(lResultTwo.output, "revisionData");
    deepEqual(lResultTwo.output, lResult.output);
    validateCruiseResult(lResultTwo.output);
  });

  it("cruising twice with non-compatible arguments yields different results", async () => {
    const lResult = await cruise(
      ["test/main/__mocks__/cache"],
      {
        cache: CACHE_FOLDER,
      },
      { bustTheCache: true },
      {},
    );
    const lCacheInstance = new Cache();
    const lOldCache = await lCacheInstance.read(CACHE_FOLDER);
    Reflect.deleteProperty(lOldCache, "revisionData");

    deepEqual(lResult.output, lOldCache);

    const lResultTwo = await cruise(
      ["test/main/__mocks__/cache", "test/main/__mocks__/cache-too"],
      {
        cache: CACHE_FOLDER,
      },
      { bustTheCache: true },
      {},
    );
    const lNewCacheInstance = new Cache();
    const lNewCache = await lNewCacheInstance.read(CACHE_FOLDER);
    Reflect.deleteProperty(lNewCache, "revisionData");
    notDeepStrictEqual(lNewCache, lOldCache);
    deepEqual(lNewCache, lResultTwo.output);
    validateCruiseResult(lNewCache);
  });
});
