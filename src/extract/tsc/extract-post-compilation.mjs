/* eslint-disable max-lines */
import { join } from "node:path";
import { getASTCached, isAvailable } from "./parse.mjs";
import getExtension from "#utl/get-extension.mjs";
import typescript from "#utl/typescript-facade.mjs";

const TS_POST_COMPILATION_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".d.ts",
  ".d.mts",
  ".d.cts",
]);

const DYNAMIC_IMPORT_RE = /\bimport\s*\(/;

const TYPE_ONLY_NODE_KINDS = typescript
  ? new Set([
      typescript.SyntaxKind.InterfaceDeclaration,
      typescript.SyntaxKind.TypeAliasDeclaration,
      typescript.SyntaxKind.TypeParameter,
      typescript.SyntaxKind.TypeReference,
      typescript.SyntaxKind.FunctionType,
      typescript.SyntaxKind.ConstructorType,
      typescript.SyntaxKind.TypeQuery,
      typescript.SyntaxKind.TypeLiteral,
      typescript.SyntaxKind.ArrayType,
      typescript.SyntaxKind.TupleType,
      typescript.SyntaxKind.OptionalType,
      typescript.SyntaxKind.RestType,
      typescript.SyntaxKind.UnionType,
      typescript.SyntaxKind.IntersectionType,
      typescript.SyntaxKind.ConditionalType,
      typescript.SyntaxKind.InferType,
      typescript.SyntaxKind.ParenthesizedType,
      typescript.SyntaxKind.ThisType,
      typescript.SyntaxKind.TypeOperator,
      typescript.SyntaxKind.IndexedAccessType,
      typescript.SyntaxKind.MappedType,
      typescript.SyntaxKind.LiteralType,
      typescript.SyntaxKind.NamedTupleMember,
      typescript.SyntaxKind.TemplateLiteralType,
      typescript.SyntaxKind.ImportType,
      typescript.SyntaxKind.TypePredicate,
      typescript.SyntaxKind.JSDocTypeExpression,
      typescript.SyntaxKind.JSDoc,
    ])
  : /* c8 ignore next */ new Set();

const AMBIENT_CHECK_KINDS = typescript
  ? new Set([
      typescript.SyntaxKind.VariableStatement,
      typescript.SyntaxKind.FunctionDeclaration,
      typescript.SyntaxKind.ClassDeclaration,
      typescript.SyntaxKind.EnumDeclaration,
      typescript.SyntaxKind.ModuleDeclaration,
    ])
  : /* c8 ignore next */ new Set();

const BODYLESS_SIGNATURE_KINDS = typescript
  ? new Set([
      typescript.SyntaxKind.FunctionDeclaration,
      typescript.SyntaxKind.MethodDeclaration,
      typescript.SyntaxKind.Constructor,
      typescript.SyntaxKind.GetAccessor,
      typescript.SyntaxKind.SetAccessor,
    ])
  : /* c8 ignore next */ new Set();

const STRING_TO_MODULE_KIND = typescript
  ? new Map([
      ["none", typescript.ModuleKind.None],
      ["commonjs", typescript.ModuleKind.CommonJS],
      ["amd", typescript.ModuleKind.AMD],
      ["umd", typescript.ModuleKind.UMD],
      ["system", typescript.ModuleKind.System],
      ["es6", typescript.ModuleKind.ES2015],
      ["es2015", typescript.ModuleKind.ES2015],
      ["es2020", typescript.ModuleKind.ES2020],
      ["es2022", typescript.ModuleKind.ES2022],
      ["esnext", typescript.ModuleKind.ESNext],
      ["node16", typescript.ModuleKind.Node16],
      ["nodenext", typescript.ModuleKind.NodeNext],
      ["preserve", typescript.ModuleKind.Preserve],
    ])
  : /* c8 ignore next */ new Map();

const STRING_TO_JSX_EMIT = typescript
  ? new Map([
      ["none", typescript.JsxEmit.None],
      ["preserve", typescript.JsxEmit.Preserve],
      ["react", typescript.JsxEmit.React],
      ["react-native", typescript.JsxEmit.ReactNative],
      ["react-jsx", typescript.JsxEmit.ReactJSX],
      ["react-jsxdev", typescript.JsxEmit.ReactJSXDev],
    ])
  : /* c8 ignore next */ new Map();

function normalizeEnumOption(pValue, pMap) {
  return typeof pValue === "string" ? pMap.get(pValue.toLowerCase()) : pValue;
}

function getEffectiveCompilerOptions(pExtension, pTSConfig) {
  const lCompilerOptions = {};

  if (pExtension === ".tsx") {
    lCompilerOptions.jsx = typescript.JsxEmit.React;
  }
  if (pExtension === ".mts" || pExtension === ".d.mts") {
    lCompilerOptions.module = typescript.ModuleKind.NodeNext;
    lCompilerOptions.target = typescript.ScriptTarget.ES2022;
  }

  const lMerged = {
    target: typescript.ScriptTarget.ES2015,
    ...lCompilerOptions,
    ...(pTSConfig?.options ?? {}),
  };

  return {
    ...lMerged,
    module: normalizeEnumOption(lMerged.module, STRING_TO_MODULE_KIND),
    jsx: normalizeEnumOption(lMerged.jsx, STRING_TO_JSX_EMIT),
  };
}

/**
 * Determines whether single-pass TypeScript AST post-compilation extraction can
 * replace `typescript.transpileModule` + `acorn` for the given file & options.
 *
 * @param {any} pCruiseOptions
 * @param {string} pFileName
 * @param {any} [pTranspileOptions]
 * @returns {boolean}
 */
export function shouldUseFastPostCompilation(
  pCruiseOptions,
  pFileName,
  pTranspileOptions,
) {
  if (
    !isAvailable() ||
    pCruiseOptions?.experimentalStats ||
    Object.keys(pTranspileOptions?.babelConfig ?? {}).length > 0
  ) {
    return false;
  }
  const lExtension = getExtension(pFileName);
  if (!TS_POST_COMPILATION_EXTENSIONS.has(lExtension)) {
    return false;
  }
  const lCompilerOptions = getEffectiveCompilerOptions(
    lExtension,
    pTranspileOptions?.tsConfig,
  );
  if (
    lCompilerOptions.importHelpers ||
    lCompilerOptions.emitDecoratorMetadata
  ) {
    return false;
  }
  const lModule = lCompilerOptions.module;
  return (
    lModule !== typescript.ModuleKind.AMD &&
    lModule !== typescript.ModuleKind.UMD &&
    lModule !== typescript.ModuleKind.System
  );
}

function getEffectiveEmitMode(pExtension, pCompilerOptions) {
  const lModule = pCompilerOptions.module;
  const lIsMts = pExtension === ".mts" || pExtension === ".d.mts";
  const lIsCts = pExtension === ".cts" || pExtension === ".d.cts";

  if (lModule === typescript.ModuleKind.CommonJS) {
    return {
      isCjs: true,
      preserveDynamicImport: false,
      preserveImportEquals: false,
    };
  }
  if (
    lModule === typescript.ModuleKind.Node16 ||
    lModule === typescript.ModuleKind.NodeNext
  ) {
    return {
      isCjs: !lIsMts,
      preserveDynamicImport: true,
      preserveImportEquals: false,
    };
  }
  if (lModule === typescript.ModuleKind.Preserve) {
    return {
      isCjs: false,
      preserveDynamicImport: true,
      preserveImportEquals: true,
    };
  }
  if (lModule === undefined && lIsCts) {
    return {
      isCjs: true,
      preserveDynamicImport: true,
      preserveImportEquals: false,
    };
  }
  if (
    lModule === undefined &&
    !lIsMts &&
    (pCompilerOptions.target ?? typescript.ScriptTarget.ES2015) <
      typescript.ScriptTarget.ES2015
  ) {
    return {
      isCjs: true,
      preserveDynamicImport: false,
      preserveImportEquals: false,
    };
  }
  return {
    isCjs: false,
    preserveDynamicImport: true,
    preserveImportEquals: false,
  };
}

function hasModifier(pNode, pKind) {
  const lModifiers = pNode.modifiers;
  if (!lModifiers) {
    return false;
  }
  for (let lIndex = 0; lIndex < lModifiers.length; lIndex++) {
    if (lModifiers[lIndex].kind === pKind) {
      return true;
    }
  }
  return false;
}

function getFirstStringArg(pCallExpr) {
  const lArgs = pCallExpr.arguments;
  if (!lArgs || lArgs.length === 0) {
    return null;
  }
  const lArg = lArgs[0];
  if (
    lArg.kind === typescript.SyntaxKind.StringLiteral ||
    lArg.kind === typescript.SyntaxKind.NoSubstitutionTemplateLiteral
  ) {
    return lArg.text;
  }
  return null;
}

function matchPropertyAccessTarget(
  pExpr,
  pExoticRequireStrings,
  pDetectProcessBuiltin,
) {
  const lProp = pExpr.name.text;
  const lObj = pExpr.expression;
  if (lObj?.kind === typescript.SyntaxKind.Identifier) {
    if (
      pDetectProcessBuiltin &&
      lObj.text === "process" &&
      lProp === "getBuiltinModule"
    ) {
      return { type: "process-builtin" };
    }
    if (pExoticRequireStrings.length > 0) {
      const lFull = `${lObj.text}.${lProp}`;
      if (pExoticRequireStrings.includes(lFull)) {
        return { type: "exotic", name: lFull };
      }
    }
    return null;
  }
  if (
    pDetectProcessBuiltin &&
    lProp === "getBuiltinModule" &&
    lObj?.kind === typescript.SyntaxKind.PropertyAccessExpression &&
    lObj.name?.kind === typescript.SyntaxKind.Identifier &&
    lObj.name.text === "process" &&
    lObj.expression?.kind === typescript.SyntaxKind.Identifier &&
    lObj.expression.text === "globalThis"
  ) {
    return { type: "process-builtin" };
  }
  return null;
}

function matchCallTarget(pExpr, pExoticRequireStrings, pDetectProcessBuiltin) {
  const lKind = pExpr.kind;
  if (lKind === typescript.SyntaxKind.Identifier) {
    if (pExpr.text === "require") {
      return { type: "require" };
    }
    if (pExoticRequireStrings.includes(pExpr.text)) {
      return { type: "exotic", name: pExpr.text };
    }
    return null;
  }
  if (lKind === typescript.SyntaxKind.ImportKeyword) {
    return { type: "dynamic-import" };
  }
  if (
    lKind === typescript.SyntaxKind.PropertyAccessExpression &&
    pExpr.name?.kind === typescript.SyntaxKind.Identifier
  ) {
    return matchPropertyAccessTarget(
      pExpr,
      pExoticRequireStrings,
      pDetectProcessBuiltin,
    );
  }
  return null;
}

function recordCallDependency(pMatch, pModuleName, pContext) {
  if (pMatch.type === "dynamic-import") {
    if (pContext.emitMode.preserveDynamicImport) {
      if (pContext.wantEs6) {
        pContext.nestedDeps.push({
          module: pModuleName,
          moduleSystem: "es6",
          dynamic: true,
          exoticallyRequired: false,
          dependencyTypes: ["dynamic-import"],
        });
      }
    } else if (pContext.wantCjs) {
      pContext.nestedDeps.push({
        module: pModuleName,
        moduleSystem: "cjs",
        dynamic: false,
        exoticallyRequired: false,
        dependencyTypes: ["require"],
      });
    }
    return;
  }
  if (!pContext.wantCjs) {
    return;
  }
  if (pMatch.type === "require") {
    pContext.nestedDeps.push({
      module: pModuleName,
      moduleSystem: "cjs",
      dynamic: false,
      exoticallyRequired: false,
      dependencyTypes: ["require"],
    });
  } else if (pMatch.type === "process-builtin") {
    pContext.nestedDeps.push({
      module: pModuleName,
      moduleSystem: "cjs",
      dynamic: false,
      exoticallyRequired: false,
      dependencyTypes: ["process-get-builtin-module"],
    });
  } else {
    pContext.nestedDeps.push({
      module: pModuleName,
      moduleSystem: "cjs",
      dynamic: false,
      exoticallyRequired: true,
      exoticRequire: pMatch.name,
      dependencyTypes: ["exotic-require"],
    });
  }
}

function recordAmdCallDependencies(pCallExpr, pContext) {
  if (
    !pContext.wantAmd ||
    pCallExpr.expression.kind !== typescript.SyntaxKind.Identifier ||
    (pCallExpr.expression.text !== "define" &&
      pCallExpr.expression.text !== "require")
  ) {
    return;
  }
  for (const lArg of pCallExpr.arguments) {
    if (lArg.kind === typescript.SyntaxKind.ArrayLiteralExpression) {
      for (const lEl of lArg.elements) {
        if (lEl.kind === typescript.SyntaxKind.StringLiteral && lEl.text) {
          pContext.nestedDeps.push({
            module: lEl.text,
            moduleSystem: "amd",
            dynamic: false,
            exoticallyRequired: false,
            dependencyTypes: ["amd-define"],
          });
        }
      }
    }
  }
}

function walkDecorators(pNode, pWalk) {
  if (!pNode.modifiers) {
    return;
  }
  for (const lModifier of pNode.modifiers) {
    if (lModifier.kind === typescript.SyntaxKind.Decorator) {
      pWalk(lModifier.expression);
    }
  }
}

function walkBindingPattern(pName, pWalk) {
  if (
    pName?.kind === typescript.SyntaxKind.ObjectBindingPattern ||
    pName?.kind === typescript.SyntaxKind.ArrayBindingPattern
  ) {
    pWalk(pName);
  }
}

function walkJsxAttributes(pNode, pWalk) {
  for (const lProp of pNode.attributes.properties) {
    if (lProp.kind === typescript.SyntaxKind.JsxAttribute) {
      if (lProp.initializer?.kind === typescript.SyntaxKind.JsxExpression) {
        pWalk(lProp.initializer.expression);
      }
    } else if (lProp.kind === typescript.SyntaxKind.JsxSpreadAttribute) {
      pWalk(lProp.expression);
    }
  }
}

function walkExportReRefs(pNode, pValueRefs) {
  if (!pValueRefs || pNode.isTypeOnly || pNode.moduleSpecifier) {
    return;
  }
  for (const lEl of pNode.exportClause.elements) {
    if (!lEl.isTypeOnly) {
      const lLocal = lEl.propertyName ?? lEl.name;
      if (lLocal?.kind === typescript.SyntaxKind.Identifier) {
        pValueRefs.add(lLocal.text);
      }
    }
  }
}

function shouldSkipNode(pNode, pKind) {
  if (TYPE_ONLY_NODE_KINDS.has(pKind)) {
    return true;
  }
  if (
    AMBIENT_CHECK_KINDS.has(pKind) &&
    hasModifier(pNode, typescript.SyntaxKind.DeclareKeyword)
  ) {
    return true;
  }
  if (BODYLESS_SIGNATURE_KINDS.has(pKind) && !pNode.body) {
    return true;
  }
  return (
    pKind === typescript.SyntaxKind.ImportDeclaration ||
    pKind === typescript.SyntaxKind.ImportEqualsDeclaration ||
    pKind === typescript.SyntaxKind.JsxClosingElement
  );
}

// eslint-disable-next-line max-lines-per-function
function createValueWalker(pContext) {
  const lSK = typescript.SyntaxKind;
  const lValueRefs = pContext.valueRefs;

  function walkCall(pNode) {
    const lMatch = matchCallTarget(
      pNode.expression,
      pContext.exoticRequireStrings,
      pContext.detectProcessBuiltin,
    );
    if (lMatch) {
      const lModStr = getFirstStringArg(pNode);
      if (lModStr) {
        recordCallDependency(lMatch, lModStr, pContext);
      }
    } else {
      recordAmdCallDependencies(pNode, pContext);
    }
    walkValue(pNode.expression);
    for (const lArg of pNode.arguments) {
      walkValue(lArg);
    }
  }

  function walkJsxTag(pNode, pKind) {
    pContext.hasJsx = true;
    const lTag =
      pKind === lSK.JsxElement ? pNode.openingElement.tagName : pNode.tagName;
    if (lValueRefs) {
      if (lTag.kind === lSK.Identifier) {
        const lFirst = lTag.text.charCodeAt(0);
        if (lFirst < 97 || lFirst > 122) {
          lValueRefs.add(lTag.text);
        }
      } else {
        walkValue(lTag);
      }
    }
  }

  function walkFunctionLike(pNode) {
    walkDecorators(pNode, walkValue);
    for (const lParam of pNode.parameters) {
      walkValue(lParam);
    }
    walkValue(pNode.body);
  }

  function walkClassLike(pNode) {
    walkDecorators(pNode, walkValue);
    if (pNode.heritageClauses) {
      for (const lClause of pNode.heritageClauses) {
        walkValue(lClause);
      }
    }
    for (const lMember of pNode.members) {
      walkValue(lMember);
    }
  }

  function walkMethodLike(pNode) {
    walkDecorators(pNode, walkValue);
    if (pNode.name?.kind === lSK.ComputedPropertyName) {
      walkValue(pNode.name.expression);
    }
    for (const lParam of pNode.parameters) {
      walkValue(lParam);
    }
    walkValue(pNode.body);
  }

  const lHandlers = new Map([
    [
      lSK.Identifier,
      (pNode) => {
        if (lValueRefs) {
          lValueRefs.add(pNode.text);
        }
      },
    ],
    [lSK.ExportDeclaration, (pNode) => walkExportReRefs(pNode, lValueRefs)],
    [
      lSK.HeritageClause,
      (pNode) => {
        if (pNode.token !== lSK.ImplementsKeyword && pNode.types) {
          for (const lType of pNode.types) {
            walkValue(lType.expression);
          }
        }
      },
    ],
    [lSK.AsExpression, (pNode) => walkValue(pNode.expression)],
    [lSK.SatisfiesExpression, (pNode) => walkValue(pNode.expression)],
    [lSK.TypeAssertionExpression, (pNode) => walkValue(pNode.expression)],
    [lSK.PropertyAccessExpression, (pNode) => walkValue(pNode.expression)],
    [
      lSK.PropertyAssignment,
      (pNode) => {
        if (pNode.name?.kind === lSK.ComputedPropertyName) {
          walkValue(pNode.name.expression);
        }
        walkValue(pNode.initializer);
      },
    ],
    [
      lSK.ShorthandPropertyAssignment,
      (pNode) => {
        if (lValueRefs && pNode.name?.kind === lSK.Identifier) {
          lValueRefs.add(pNode.name.text);
        }
        walkValue(pNode.objectAssignmentInitializer);
      },
    ],
    [
      lSK.PropertyDeclaration,
      (pNode) => {
        walkDecorators(pNode, walkValue);
        if (pNode.name?.kind === lSK.ComputedPropertyName) {
          walkValue(pNode.name.expression);
        }
        walkValue(pNode.initializer);
      },
    ],
    [
      lSK.Parameter,
      (pNode) => {
        walkDecorators(pNode, walkValue);
        walkBindingPattern(pNode.name, walkValue);
        walkValue(pNode.initializer);
      },
    ],
    [
      lSK.VariableDeclaration,
      (pNode) => {
        walkDecorators(pNode, walkValue);
        walkBindingPattern(pNode.name, walkValue);
        walkValue(pNode.initializer);
      },
    ],
    [
      lSK.BindingElement,
      (pNode) => {
        if (pNode.propertyName?.kind === lSK.ComputedPropertyName) {
          walkValue(pNode.propertyName.expression);
        }
        walkBindingPattern(pNode.name, walkValue);
        walkValue(pNode.initializer);
      },
    ],
    [lSK.CallExpression, walkCall],
    [
      lSK.NewExpression,
      (pNode) => {
        walkValue(pNode.expression);
        if (pNode.arguments) {
          for (const lArg of pNode.arguments) {
            walkValue(lArg);
          }
        }
      },
    ],
    [
      lSK.TaggedTemplateExpression,
      (pNode) => {
        walkValue(pNode.tag);
        walkValue(pNode.template);
      },
    ],
    [lSK.JsxOpeningElement, (pNode) => walkJsxAttributes(pNode, walkValue)],
    [
      lSK.JsxSelfClosingElement,
      (pNode) => {
        walkJsxTag(pNode, lSK.JsxSelfClosingElement);
        walkJsxAttributes(pNode, walkValue);
      },
    ],
    [lSK.FunctionDeclaration, walkFunctionLike],
    [lSK.FunctionExpression, walkFunctionLike],
    [lSK.ArrowFunction, walkFunctionLike],
    [lSK.ClassDeclaration, walkClassLike],
    [lSK.ClassExpression, walkClassLike],
    [lSK.MethodDeclaration, walkMethodLike],
    [lSK.GetAccessor, walkMethodLike],
    [lSK.SetAccessor, walkMethodLike],
  ]);

  function walkValue(pNode) {
    if (!pNode) {
      return;
    }
    /* c8 ignore start */
    if (typescript.isReparsed(pNode)) {
      return;
    }
    /* c8 ignore stop */
    const lKind = pNode.kind;
    if (shouldSkipNode(pNode, lKind)) {
      return;
    }
    if (lKind === lSK.JsxElement) {
      walkJsxTag(pNode, lKind);
    } else if (lKind === lSK.JsxFragment) {
      pContext.hasJsx = true;
      pContext.hasJsxFragment = true;
    }
    const lHandler = lHandlers.get(lKind);
    if (lHandler) {
      lHandler(pNode);
      return;
    }
    typescript.forEachChild(pNode, walkValue);
  }

  return walkValue;
}

function isImportClauseUsed(pClause, pValueRefs) {
  if (pClause.name && pValueRefs.has(pClause.name.text)) {
    return true;
  }
  const lNamed = pClause.namedBindings;
  if (!lNamed) {
    return false;
  }
  if (lNamed.kind === typescript.SyntaxKind.NamespaceImport) {
    return pValueRefs.has(lNamed.name.text);
  }
  for (const lEl of lNamed.elements) {
    if (!lEl.isTypeOnly && pValueRefs.has(lEl.name.text)) {
      return true;
    }
  }
  return false;
}

function pushStaticDependency(pResult, pModuleName, pEs6DepType, pContext) {
  if (pContext.emitMode.isCjs) {
    if (pContext.wantCjs) {
      pResult.push({
        module: pModuleName,
        moduleSystem: "cjs",
        dynamic: false,
        exoticallyRequired: false,
        dependencyTypes: ["require"],
      });
    }
  } else if (pContext.wantEs6) {
    pResult.push({
      module: pModuleName,
      moduleSystem: "es6",
      dynamic: false,
      exoticallyRequired: false,
      dependencyTypes: [pEs6DepType],
    });
  }
}

function needsBodyWalkUnderVerbatim(
  pSourceText,
  pExtension,
  pCompilerOptions,
  pContext,
) {
  if (
    pExtension === ".tsx" &&
    (pCompilerOptions.jsx === typescript.JsxEmit.ReactJSX ||
      pCompilerOptions.jsx === typescript.JsxEmit.ReactJSXDev)
  ) {
    return true;
  }
  if (pContext.wantCjs) {
    if (
      pSourceText.includes("require") ||
      (pContext.detectProcessBuiltin &&
        pSourceText.includes("getBuiltinModule")) ||
      pContext.exoticRequireStrings.some((pStr) => pSourceText.includes(pStr))
    ) {
      return true;
    }
  }
  if (pContext.wantEs6 && DYNAMIC_IMPORT_RE.test(pSourceText)) {
    return true;
  }
  return pContext.wantAmd && pSourceText.includes("define");
}

function collectImportStatement(pStmt, pVerbatim, pContext, pResult) {
  if (!pStmt.moduleSpecifier?.text) {
    return;
  }
  const lClause = pStmt.importClause;
  const lKeep =
    !lClause ||
    (!lClause.isTypeOnly &&
      (pVerbatim || isImportClauseUsed(lClause, pContext.valueRefs)));
  if (lKeep) {
    pushStaticDependency(
      pResult,
      pStmt.moduleSpecifier.text,
      "import",
      pContext,
    );
  }
}

function collectExportStatement(pStmt, pVerbatim, pContext, pResult) {
  if (!pStmt.moduleSpecifier?.text || pStmt.isTypeOnly) {
    return;
  }
  const lKeep =
    pVerbatim ||
    !pStmt.exportClause?.elements ||
    pStmt.exportClause.elements.some((pEl) => !pEl.isTypeOnly);
  if (lKeep) {
    pushStaticDependency(
      pResult,
      pStmt.moduleSpecifier.text,
      "export",
      pContext,
    );
  }
}

function collectImportEqualsStatement(pStmt, pVerbatim, pContext, pResult) {
  const lSK = typescript.SyntaxKind;
  if (
    pStmt.isTypeOnly ||
    pStmt.moduleReference?.kind !== lSK.ExternalModuleReference ||
    !pStmt.moduleReference.expression?.text ||
    (!pContext.emitMode.isCjs && !pContext.emitMode.preserveImportEquals) ||
    !pContext.wantCjs
  ) {
    return;
  }
  const lKeep =
    hasModifier(pStmt, lSK.ExportKeyword) ||
    pVerbatim ||
    pContext.valueRefs.has(pStmt.name.text);
  if (lKeep) {
    pResult.push({
      module: pStmt.moduleReference.expression.text,
      moduleSystem: "cjs",
      dynamic: false,
      exoticallyRequired: false,
      dependencyTypes: ["require"],
    });
  }
}

function collectTopLevelDependencies(
  pStatements,
  pVerbatim,
  pContext,
  pResult,
) {
  const lSK = typescript.SyntaxKind;

  for (const lStmt of pStatements) {
    if (lStmt.kind === lSK.ImportDeclaration) {
      collectImportStatement(lStmt, pVerbatim, pContext, pResult);
    } else if (lStmt.kind === lSK.ExportDeclaration) {
      collectExportStatement(lStmt, pVerbatim, pContext, pResult);
    } else if (lStmt.kind === lSK.ImportEqualsDeclaration) {
      collectImportEqualsStatement(lStmt, pVerbatim, pContext, pResult);
    }
  }
}

function applyJsxFactoryRefs(pContext, pCompilerOptions) {
  if (!pContext.valueRefs || !pContext.hasJsx) {
    return;
  }
  const lFactory = (pCompilerOptions.jsxFactory || "React.createElement").split(
    ".",
  )[0];
  pContext.valueRefs.add(lFactory);
  if (pContext.hasJsxFragment && pCompilerOptions.jsxFragmentFactory) {
    pContext.valueRefs.add(pCompilerOptions.jsxFragmentFactory.split(".")[0]);
  }
}

function pushJsxRuntimeDependency(pResult, pContext, pCompilerOptions) {
  if (
    !pContext.hasJsx ||
    (pCompilerOptions.jsx !== typescript.JsxEmit.ReactJSX &&
      pCompilerOptions.jsx !== typescript.JsxEmit.ReactJSXDev)
  ) {
    return;
  }
  const lJsxSource = pCompilerOptions.jsxImportSource || "react";
  const lJsxSuffix =
    pCompilerOptions.jsx === typescript.JsxEmit.ReactJSXDev
      ? "/jsx-dev-runtime"
      : "/jsx-runtime";
  pushStaticDependency(
    pResult,
    `${lJsxSource}${lJsxSuffix}`,
    "import",
    pContext,
  );
}

/**
 * Extracts post-compilation dependencies from a TypeScript AST in a single pass,
 * matching `typescript.transpileModule` + `acorn` without transpiling or re-parsing.
 *
 * @param {any} pCruiseOptions
 * @param {string} pFileName
 * @param {any} [pTranspileOptions]
 * @returns {any[]}
 */
export function extractPostCompilation(
  pCruiseOptions,
  pFileName,
  pTranspileOptions,
) {
  const lExtension = getExtension(pFileName);
  const lCompilerOptions = getEffectiveCompilerOptions(
    lExtension,
    pTranspileOptions?.tsConfig,
  );
  const lVerbatim =
    Boolean(lCompilerOptions.verbatimModuleSyntax) ||
    lCompilerOptions.importsNotUsedAsValues === 1 ||
    lCompilerOptions.importsNotUsedAsValues === 2;
  const lSourceFile = getASTCached(
    join(pCruiseOptions.baseDir, pFileName),
    pTranspileOptions,
  );
  const lModuleSystems = pCruiseOptions.moduleSystems;
  const lContext = {
    emitMode: getEffectiveEmitMode(lExtension, lCompilerOptions),
    wantCjs: lModuleSystems.includes("cjs"),
    wantEs6: lModuleSystems.includes("es6"),
    wantAmd: lModuleSystems.includes("amd"),
    exoticRequireStrings: pCruiseOptions.exoticRequireStrings || [],
    detectProcessBuiltin: Boolean(
      pCruiseOptions.detectProcessBuiltinModuleCalls,
    ),
    valueRefs: lVerbatim ? null : new Set(),
    hasJsx: false,
    hasJsxFragment: false,
    nestedDeps: [],
  };

  const lStatements = lSourceFile.statements || [];
  if (
    !lVerbatim ||
    needsBodyWalkUnderVerbatim(
      lSourceFile.text,
      lExtension,
      lCompilerOptions,
      lContext,
    )
  ) {
    const lWalk = createValueWalker(lContext);
    for (const lStmt of lStatements) {
      lWalk(lStmt);
    }
  }

  applyJsxFactoryRefs(lContext, lCompilerOptions);

  const lResult = [];
  pushJsxRuntimeDependency(lResult, lContext, lCompilerOptions);
  collectTopLevelDependencies(lStatements, lVerbatim, lContext, lResult);
  for (const lDep of lContext.nestedDeps) {
    lResult.push(lDep);
  }
  return lResult;
}
