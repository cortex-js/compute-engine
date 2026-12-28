// This module wires up lazy references that break circular dependencies.
// Import it once from the main entry point (index.ts) so the registrations
// run before any user code.

import { _setFoldZeroProducts } from './compare.js';
import { foldZeroProducts } from './maybe-zero.js';
import { expand } from './expand.js';
import { _setExpand } from './compare.js';

import { serializeJson, _setProduct } from './serialize.js';
import {
  _setSerializeJson,
  _setExpandForIs,
  _setGetPolynomialCoefficients,
  _setGetPolynomialDegree,
  _setFindUnivariateRoots,
} from './abstract-boxed-expression.js';

import { Product } from './arithmetic-mul-div.js';
import {
  polynomialDegree,
  reducedPolynomialCoefficients,
} from './polynomials.js';

import { findUnivariateRoots } from './solve.js';

import { implicitCompile } from '../implicit-compile.js';
import { _setCompile } from './stochastic-equal.js';

import { failedDictionaryCouldFit, validateArguments } from './validate.js';
import { declaredArgumentUndecided } from './boxed-function.js';
import { foldReplacedValue } from './replaced-formula.js';
import {
  _setDeclaredArgumentUndecided,
  _setFoldReplacedValue,
  _setFailedDictionaryCouldFit,
  _setValidateArguments,
  functionWithReachableNames,
  namesReadIn,
  renameCapturingBinder,
} from '../function-utils.js';
import { repairProvisionalDependents } from './provisional-repair.js';
import {
  _setFreeNames,
  _setFunctionWithReachableNames,
  _setMemberLiterals,
  _setRenameBinder,
  namesReadThroughValues,
} from './utils.js';
import { _setNamesOfCaller } from './quotation.js';
import { memberImplementationLiterals } from '../engine-protocols.js';
import { _setProvisionalRepair } from './provisional-application.js';

import { add } from './arithmetic-add.js';
import { _setFieldAddN } from '../tensor/tensor-fields.js';

_setExpand(expand);
_setExpandForIs(expand);
_setFoldZeroProducts((expr) => foldZeroProducts(expr));
_setSerializeJson(serializeJson);
_setProduct(Product);
// The stochastic-equality probes are an implicit compilation path: route them
// through `implicitCompile` so they honor the `ce.jit` flag (and its CSP
// latch); a no-compile returns an empty record, and the caller's interpreter
// fallback takes over. The compilation is in the default `'strict'` mode;
// `stochasticEqual` evaluates a point where the compiled value is `NaN`
// again with the interpreter, which gives the complex value.
_setCompile(
  (expr) => implicitCompile(expr.engine, expr, 'stochastic-equal') ?? {}
);
_setGetPolynomialCoefficients((expr, v) =>
  reducedPolynomialCoefficients(foldZeroProducts(expr, [v]), v)
);
_setGetPolynomialDegree((expr, v) =>
  polynomialDegree(foldZeroProducts(expr, [v]), v)
);
_setFindUnivariateRoots(findUnivariateRoots);
_setValidateArguments(validateArguments);
_setFailedDictionaryCouldFit(failedDictionaryCouldFit);
_setDeclaredArgumentUndecided(declaredArgumentUndecided);
_setFoldReplacedValue(foldReplacedValue);
_setFieldAddN(add);
_setProvisionalRepair(repairProvisionalDependents);
_setFreeNames(namesReadIn);
_setNamesOfCaller(namesReadThroughValues);
_setFunctionWithReachableNames(functionWithReachableNames);
_setMemberLiterals(memberImplementationLiterals);
_setRenameBinder((node, names, values = []) =>
  renameCapturingBinder(node, names, values, false)
);
