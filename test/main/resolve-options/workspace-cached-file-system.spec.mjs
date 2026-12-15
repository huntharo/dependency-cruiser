import { deepEqual, equal, ok, throws } from "node:assert/strict";
import fs, {
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WorkspaceCachedFileSystem, {
  buildLowerBloom,
  testLowerBloom,
} from "#main/resolve-options/workspace-cached-file-system.mjs";

describe("[U] main/resolve-options/workspace-cached-file-system", () => {
  let lTmpDir;

  beforeEach(() => {
    lTmpDir = mkdtempSync(join(tmpdir(), "depcruise-wcfs-"));
    mkdirSync(join(lTmpDir, "sub"));
    writeFileSync(join(lTmpDir, "index.js"), "export const a = 1;\n");
    writeFileSync(
      join(lTmpDir, "package.json"),
      JSON.stringify({ name: "pkg" }),
    );
    writeFileSync(join(lTmpDir, "bad.json"), "{not-json");
    writeFileSync(join(lTmpDir, "big.bin"), Buffer.alloc(70000, 65));
    writeFileSync(join(lTmpDir, "sub", "Mod.ts"), "export const b = 2;\n");
    symlinkSync(join(lTmpDir, "index.js"), join(lTmpDir, "link.js"));
    symlinkSync(join(lTmpDir, "sub"), join(lTmpDir, "link-dir"));
    symlinkSync(
      join(lTmpDir, "does-not-exist"),
      join(lTmpDir, "dangling-link"),
    );
  });

  afterEach(() => {
    rmSync(lTmpDir, { recursive: true, force: true });
  });

  it("buildLowerBloom and testLowerBloom match ASCII-lowercased entries and scale word count", () => {
    const lEntries = new Map();
    for (let lIndex = 0; lIndex < 40; lIndex++) {
      lEntries.set(`FileName_${lIndex}.TS`, 1);
    }
    const lBloom = buildLowerBloom(lEntries);
    ok(lBloom.length >= 16);
    equal(testLowerBloom(lBloom, "filename_0.ts"), true);
    equal(testLowerBloom(lBloom, "FILENAME_39.TS"), true);
    equal(testLowerBloom(lBloom, "definitely_absent_xyz_999.vue"), false);
  });

  it("stats regular files, directories, symlinks, root paths, and caches misses with singleton ENOENT", () => {
    const lFs = new WorkspaceCachedFileSystem(fs);

    const lFileStat = lFs.statSync(join(lTmpDir, "index.js"));
    equal(lFileStat.isFile(), true);
    equal(lFileStat.isDirectory(), false);
    equal(lFileStat.isSymbolicLink(), false);

    const lDirStat = lFs.statSync(join(lTmpDir, "sub"));
    equal(lDirStat.isFile(), false);
    equal(lDirStat.isDirectory(), true);
    equal(lDirStat.isSymbolicLink(), false);

    // Symlink to file and symlink to dir, hit twice to cover fallback cache
    equal(lFs.statSync(join(lTmpDir, "link.js")).isFile(), true);
    equal(lFs.statSync(join(lTmpDir, "link.js")).isFile(), true);
    equal(lFs.statSync(join(lTmpDir, "link-dir")).isDirectory(), true);

    // Dangling symlink (cached negative fallbackStat)
    throws(() => lFs.statSync(join(lTmpDir, "dangling-link")), {
      code: "ENOENT",
    });
    throws(() => lFs.statSync(join(lTmpDir, "dangling-link")), {
      code: "ENOENT",
    });

    // Missing file in existing dir + missing nested dir under regular file & missing parent
    throws(() => lFs.statSync(join(lTmpDir, "missing.ts")), { code: "ENOENT" });
    throws(() => lFs.statSync(join(lTmpDir, "index.js", "package.json")), {
      code: "ENOENT",
    });
    throws(() => lFs.statSync(join(lTmpDir, "no-such-dir", "a.ts")), {
      code: "ENOENT",
    });
    throws(() => lFs.statSync(join(lTmpDir, "no-such-dir", "deep", "a.ts")), {
      code: "ENOENT",
    });

    // Root path & Buffer path & options passthrough
    equal(lFs.statSync("/").isDirectory(), true);
    equal(lFs.statSync(Buffer.from(join(lTmpDir, "index.js"))).isFile(), true);
    ok(lFs.statSync(join(lTmpDir, "index.js"), { bigint: true }).size >= 0n);
  });

  it("handles case-sensitive and case-insensitive modes cleanly", () => {
    const lCaseSensitiveFs = new WorkspaceCachedFileSystem(fs, {
      caseInsensitive: false,
    });
    throws(() => lCaseSensitiveFs.statSync(join(lTmpDir, "sub", "mod.ts")), {
      code: "ENOENT",
    });

    const lCaseInsensitiveFs = new WorkspaceCachedFileSystem(fs, {
      caseInsensitive: true,
    });
    throws(
      () => lCaseInsensitiveFs.statSync(join(lTmpDir, "sub", "absent.vue")),
      {
        code: "ENOENT",
      },
    );
    // Bloom hit triggers fallbackStat
    try {
      const lStat = lCaseInsensitiveFs.statSync(join(lTmpDir, "sub", "mod.ts"));
      equal(lStat.isFile(), true);
    } catch (pError) {
      // On case-sensitive Linux filesystems fallbackStat throws ENOENT
      equal(pError.code, "ENOENT");
    }
  });

  it("handles readlinkSync for regular files, symlinks, missing entries, root, and options", () => {
    const lFs = new WorkspaceCachedFileSystem(fs);

    throws(() => lFs.readlinkSync(join(lTmpDir, "index.js")), {
      code: "EINVAL",
    });
    throws(() => lFs.readlinkSync(join(lTmpDir, "sub")), { code: "EINVAL" });
    throws(() => lFs.readlinkSync(join(lTmpDir, "nope.js")), {
      code: "ENOENT",
    });
    throws(() => lFs.readlinkSync(join(lTmpDir, "no-dir", "nope.js")), {
      code: "ENOENT",
    });
    throws(() => lFs.readlinkSync("/"), { code: "EINVAL" });
    throws(() => lFs.readlinkSync("/"), { code: "EINVAL" });

    const lTarget = lFs.readlinkSync(join(lTmpDir, "link.js"));
    equal(lTarget, join(lTmpDir, "index.js"));
    // Cached hit
    equal(lFs.readlinkSync(Buffer.from(join(lTmpDir, "link.js"))), lTarget);
    // Options passthrough
    equal(lFs.readlinkSync(join(lTmpDir, "link.js"), "utf8"), lTarget);
  });

  it("handles readFileSync, readJsonSync, readdirSync, realpathSync, and purge", () => {
    const lFs = new WorkspaceCachedFileSystem(fs);

    const lBuf1 = lFs.readFileSync(join(lTmpDir, "index.js"));
    const lBuf2 = lFs.readFileSync(Buffer.from(join(lTmpDir, "index.js")));
    equal(lBuf1, lBuf2);
    equal(
      lFs.readFileSync(join(lTmpDir, "index.js"), "utf8"),
      "export const a = 1;\n",
    );
    // Large file bypasses cache
    equal(lFs.readFileSync(join(lTmpDir, "big.bin")).length, 70000);

    // readJsonSync: valid (cached), invalid (cached error), missing
    deepEqual(lFs.readJsonSync(join(lTmpDir, "package.json")), { name: "pkg" });
    deepEqual(lFs.readJsonSync(Buffer.from(join(lTmpDir, "package.json"))), {
      name: "pkg",
    });
    throws(() => lFs.readJsonSync(join(lTmpDir, "bad.json")));
    throws(() => lFs.readJsonSync(join(lTmpDir, "bad.json")));
    throws(() => lFs.readJsonSync(join(lTmpDir, "missing.json")), {
      code: "ENOENT",
    });

    // readdirSync
    ok(lFs.readdirSync(lTmpDir).includes("index.js"));
    ok(lFs.readdirSync(Buffer.from(lTmpDir)).includes("sub"));
    ok(lFs.readdirSync(lTmpDir, { withFileTypes: true }).length > 0);
    throws(() => lFs.readdirSync(join(lTmpDir, "nope")), { code: "ENOENT" });

    // realpathSync
    const lReal = lFs.realpathSync(join(lTmpDir, "link.js"));
    equal(lFs.realpathSync(Buffer.from(join(lTmpDir, "link.js"))), lReal);
    equal(lFs.realpathSync(join(lTmpDir, "link.js"), "utf8"), lReal);
    throws(() => lFs.realpathSync(join(lTmpDir, "nope")), { code: "ENOENT" });
    throws(() => lFs.realpathSync(join(lTmpDir, "nope")), { code: "ENOENT" });

    // purge clears all caches cleanly
    lFs.purge();
    writeFileSync(join(lTmpDir, "added.js"), "export const c = 3;\n");
    equal(lFs.statSync(join(lTmpDir, "added.js")).isFile(), true);
  });

  it("handles synthetic dirents with non-file/dir/symlink kinds and non-EINVAL readlink errors", () => {
    const lCustomStat = {
      isFile: () => false,
      isDirectory: () => false,
      isSymbolicLink: () => false,
    };
    const lMockFs = {
      readdirSync: () => [
        {
          name: "fifo",
          isSymbolicLink: () => false,
          isFile: () => false,
          isDirectory: () => false,
        },
        {
          name: "badlink",
          isSymbolicLink: () => true,
          isFile: () => false,
          isDirectory: () => false,
        },
      ],
      statSync: (pPath) => (pPath.includes("fifo") ? lCustomStat : undefined),
      readlinkSync: () => {
        const lErr = new Error("EACCES");
        lErr.code = "EACCES";
        throw lErr;
      },
    };
    const lFs = new WorkspaceCachedFileSystem(lMockFs, {
      caseInsensitive: false,
    });
    equal(lFs.statSync("/virtual/fifo"), lCustomStat);
    throws(() => lFs.readlinkSync("/virtual/badlink"), { code: "EACCES" });
    throws(() => lFs.statSync("relative-no-slash"), { code: "ENOENT" });
  });
});
