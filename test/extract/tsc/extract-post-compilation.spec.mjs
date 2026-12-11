import { deepEqual, equal } from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  extractPostCompilation,
  shouldUseFastPostCompilation,
} from "#extract/tsc/extract-post-compilation.mjs";
import { clearCache as clearTscCache } from "#extract/tsc/parse.mjs";
import { extract as acornExtract } from "#extract/acorn/extract.mjs";
import { clearCache as clearAcornCache } from "#extract/acorn/parse.mjs";
import { uniqBy } from "#utl/array-util.mjs";

function depKey(pDep) {
  return `${pDep.module} ${pDep.moduleSystem} ${(pDep.dependencyTypes || []).includes("type-only")}`;
}

function normalize(pDeps) {
  return uniqBy(pDeps, depKey).sort((pLeft, pRight) =>
    depKey(pLeft).localeCompare(depKey(pRight)),
  );
}

describe("[I] extract/tsc/extract-post-compilation", () => {
  let lTmpDir;

  beforeEach(() => {
    lTmpDir = mkdtempSync(join(tmpdir(), "depcruise-tspost-"));
    clearTscCache();
    clearAcornCache();
  });

  afterEach(() => {
    clearTscCache();
    clearAcornCache();
    rmSync(lTmpDir, { recursive: true, force: true });
  });

  function cruiseOptions(pOverrides = {}) {
    return {
      baseDir: lTmpDir,
      moduleSystems: ["cjs", "es6", "amd", "tsd"],
      exoticRequireStrings: [],
      detectProcessBuiltinModuleCalls: false,
      ...pOverrides,
    };
  }

  function assertMatchesOracle(
    pFileName,
    pSource,
    pCruiseOverrides = {},
    pTranspileOptions = {},
  ) {
    writeFileSync(join(lTmpDir, pFileName), pSource);
    clearTscCache();
    clearAcornCache();
    const lOptions = cruiseOptions(pCruiseOverrides);
    const lFast = normalize(
      extractPostCompilation(lOptions, pFileName, pTranspileOptions),
    );
    const lOracle = normalize(
      acornExtract(lOptions, pFileName, pTranspileOptions),
    );
    deepEqual(lFast, lOracle);
    return lFast;
  }

  it("gates fast post-compilation cleanly based on options and extension", () => {
    equal(shouldUseFastPostCompilation({}, "a.ts", {}), true);
    equal(shouldUseFastPostCompilation({}, "a.tsx", {}), true);
    equal(shouldUseFastPostCompilation({}, "a.mts", {}), true);
    equal(shouldUseFastPostCompilation({}, "a.cts", {}), true);
    equal(shouldUseFastPostCompilation({}, "a.js", {}), false);
    equal(
      shouldUseFastPostCompilation({ experimentalStats: true }, "a.ts", {}),
      false,
    );
    equal(
      shouldUseFastPostCompilation({}, "a.ts", {
        babelConfig: { presets: [] },
      }),
      false,
    );
    equal(
      shouldUseFastPostCompilation({}, "a.ts", {
        tsConfig: { options: { importHelpers: true } },
      }),
      false,
    );
    equal(
      shouldUseFastPostCompilation({}, "a.ts", {
        tsConfig: { options: { emitDecoratorMetadata: true } },
      }),
      false,
    );
    equal(
      shouldUseFastPostCompilation({}, "a.ts", {
        tsConfig: { options: { module: "amd" } },
      }),
      false,
    );
    equal(
      shouldUseFastPostCompilation({}, "a.ts", {
        tsConfig: { options: { module: "umd" } },
      }),
      false,
    );
    equal(
      shouldUseFastPostCompilation({}, "a.ts", {
        tsConfig: { options: { module: "system" } },
      }),
      false,
    );
  });

  it("matches transpileModule + acorn for ESNext usage-tracked elision, re-exports, classes, decorators, and destructuring", () => {
    const lSource = `
      import "./side-effect";
      import type { TypeOnly } from "./type-only";
      import { type InlineTypeOnly } from "./inline-type-only";
      import { UnusedVal } from "./unused-val";
      import DefaultUsed from "./default-used";
      import DefaultUnused from "./default-unused";
      import * as NsUsed from "./ns-used";
      import * as NsUnused from "./ns-unused";
      import { UsedVal, ReExported, BaseClass, Dec, CompKey, TagFn, Ctor, ShorthandVal, ComputedBind, ParamDef, TypeOnlyUsedInType } from "./mixed";
      import { AsExpr, SatisfiesExpr, PropAccessVal, DefaultArr } from "./exprs";
      export { ReExported };
      export type { TypeOnly };
      export { Foo } from "./reexport-val";
      export type { Bar } from "./reexport-type";
      export { type Baz } from "./reexport-inline-type";
      export * from "./reexport-star";

      declare const ignored: UnusedVal;
      declare function ignoredFn(): typeof NsUnused;
      interface LocalIface { a: TypeOnlyUsedInType; }
      type LocalAlias = UnusedVal;
      function overloaded(x: number): number;
      function overloaded(x: number): number { return x; }

      @Dec
      class Sub extends BaseClass implements LocalIface {
        @Dec
        [CompKey] = UsedVal;
        plainField?: UnusedVal;
        @Dec
        [CompKey + 1](@Dec { [ComputedBind]: [a = DefaultArr] } = ParamDef) {
          return a;
        }
        get prop() { return DefaultUsed; }
      }

      const obj = { [CompKey]: PropAccessVal.x, ShorthandVal, other: AsExpr as LocalIface };
      const sat = SatisfiesExpr satisfies unknown;
      const inst = new Ctor<LocalIface>(NsUsed.fn());
      const tagged = TagFn\`hello\`;
      const arrow = (p = 1) => p;
      const fnExpr = function(p = 2) { return p; };
      const clsExpr = class extends BaseClass {};
      export { Sub, obj, sat, inst, tagged, arrow, fnExpr, clsExpr, overloaded };
    `;

    assertMatchesOracle(
      "complex.ts",
      lSource,
      {},
      { tsConfig: { options: { module: "esnext", target: 9 } } },
    );
  });

  it("matches transpileModule + acorn for verbatimModuleSyntax fast-path and nested calls", () => {
    // Pure top-level imports/exports without require/import()/define skips body walk
    assertMatchesOracle(
      "verbatim-clean.ts",
      `
        import type { A } from "./a";
        import { type B } from "./b";
        import { C } from "./c";
        export { type D } from "./d";
        export const x = C;
      `,
      {},
      {
        tsConfig: {
          options: { module: "esnext", verbatimModuleSyntax: true },
        },
      },
    );

    // Nested require, dynamic import, exotic require, process.getBuiltinModule, AMD define
    // Nested require, dynamic import, exotic require, process.getBuiltinModule, AMD define
    assertMatchesOracle(
      "verbatim-nested.ts",
      `
        import { A } from "./a";
        const r = require("./cjs-dep");
        const rTmpl = require(\`./cjs-tmpl\`);
        const rNonStr = require(variable);
        const rEmpty = require();
        const dyn = import("./dyn-dep");
        const ex1 = customReq("./ex1");
        const ex2 = window.customReq("./ex2");
        const exMiss = window.other("./nope");
        const bi1 = process.getBuiltinModule("node:fs");
        const bi2 = globalThis.process.getBuiltinModule("node:path");
        define(["./amd-dep", 42], () => {});
        export { A, r, rTmpl, rNonStr, rEmpty, dyn, ex1, ex2, exMiss, bi1, bi2 };
      `,
      {
        exoticRequireStrings: ["customReq", "window.customReq"],
        detectProcessBuiltinModuleCalls: true,
      },
      {
        tsConfig: {
          options: { module: "esnext", verbatimModuleSyntax: true },
        },
      },
    );

    // Dynamic import only under verbatimModuleSyntax (without require)
    assertMatchesOracle(
      "verbatim-dyn-only.ts",
      `
        import { A } from "./a";
        export const load = () => import("./lazy");
        export { A };
      `,
      {},
      {
        tsConfig: {
          options: { module: "esnext", verbatimModuleSyntax: true },
        },
      },
    );

    // Import-equals erased under esnext
    assertMatchesOracle(
      "verbatim-eq-erased.ts",
      `
        import eq = require("./erased-in-esnext");
        export { eq };
      `,
      {},
      {
        tsConfig: {
          options: { module: "esnext", verbatimModuleSyntax: true },
        },
      },
    );

    // TSX with react-jsx under verbatimModuleSyntax
    assertMatchesOracle(
      "verbatim-jsx.tsx",
      `export const El = () => <div />;`,
      {},
      {
        tsConfig: {
          options: {
            module: "esnext",
            jsx: "react-jsx",
            verbatimModuleSyntax: true,
          },
        },
      },
    );
  });

  it("matches transpileModule + acorn across CommonJS, NodeNext, Preserve, .cts, .mts, and ES5 target", () => {
    const lSrc = `
      import { x } from "./a";
      export { y } from "./b";
      import eqUsed = require("./eq-used");
      import eqUnused = require("./eq-unused");
      export import eqExported = require("./eq-exported");
      const d = import("./dyn");
      console.log(x, eqUsed, d);
    `;

    assertMatchesOracle(
      "cjs.ts",
      lSrc,
      {},
      { tsConfig: { options: { module: "commonjs", target: 2 } } },
    );
    assertMatchesOracle(
      "nodenext.ts",
      lSrc,
      {},
      { tsConfig: { options: { module: "nodenext", target: 9 } } },
    );
    assertMatchesOracle(
      "nodenext.mts",
      `import { x } from "./a"; console.log(x);`,
      {},
      { tsConfig: { options: { module: "nodenext", target: 9 } } },
    );
    assertMatchesOracle(
      "preserve.ts",
      `import { x } from "./a"; import eq = require("./eq"); console.log(x, eq);`,
      {},
      { tsConfig: { options: { module: "preserve" } } },
    );
    assertMatchesOracle(
      "default.cts",
      `import { x } from "./a"; console.log(x);`,
      {},
      {},
    );
    assertMatchesOracle(
      "default.mts",
      `import { x } from "./a"; console.log(x);`,
      {},
      {},
    );
    assertMatchesOracle(
      "es5-default.ts",
      `import { x } from "./a"; const d = import("./dyn"); console.log(x, d);`,
      {},
      { tsConfig: { options: { target: 1 } } },
    );
  });

  it("matches transpileModule + acorn for TSX with React, ReactJSX, ReactJSXDev, Preserve, and custom factories", () => {
    const lTsx = `
      import React from "react";
      import { CustomComp, PropVal, SpreadVal, UnusedComp } from "./comps";
      import * as UI from "./ui";
      export const View = () => (
        <>
          <div className="x" data-v={PropVal} {...SpreadVal}>
            <CustomComp />
            <UI.Button />
          </div>
        </>
      );
    `;

    assertMatchesOracle(
      "classic.tsx",
      lTsx,
      {},
      { tsConfig: { options: { module: "esnext", jsx: "react" } } },
    );
    assertMatchesOracle(
      "react-jsx.tsx",
      lTsx,
      {},
      {
        tsConfig: {
          options: {
            module: "esnext",
            jsx: "react-jsx",
            jsxImportSource: "preact",
          },
        },
      },
    );
    assertMatchesOracle(
      "react-jsxdev.tsx",
      lTsx,
      {},
      { tsConfig: { options: { module: "commonjs", jsx: "react-jsxdev" } } },
    );
    assertMatchesOracle(
      "custom-factory.tsx",
      `import { h, Frag } from "./jsx"; export const V = () => <><span /></>;`,
      {},
      {
        tsConfig: {
          options: {
            module: "esnext",
            jsx: "react",
            jsxFactory: "h",
            jsxFragmentFactory: "Frag",
          },
        },
      },
    );
  });

  it("respects moduleSystems filtering for cjs, es6, and amd", () => {
    const lSrc = `
      import { a } from "./a";
      const b = require("./b");
      const c = import("./c");
      define(["./d"], () => {});
      export { a, b, c };
    `;
    assertMatchesOracle(
      "only-es6.ts",
      lSrc,
      { moduleSystems: ["es6"] },
      { tsConfig: { options: { module: "esnext" } } },
    );
    assertMatchesOracle(
      "only-cjs.ts",
      lSrc,
      { moduleSystems: ["cjs"] },
      { tsConfig: { options: { module: "esnext" } } },
    );
    assertMatchesOracle(
      "only-es6-cjs-emit.ts",
      lSrc,
      { moduleSystems: ["es6"] },
      { tsConfig: { options: { module: "commonjs" } } },
    );
  });
});
