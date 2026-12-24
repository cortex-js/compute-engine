/**
 * Re-export the unit registry from its canonical location in numerics/.
 *
 * The unit registry lives in numerics/ so that lower layers (like
 * latex-syntax/) can access it without violating the layered dependency
 * rules.
 */
export {
  type DimensionVector,
  type UnitExpression,
  dimensionsEqual,
  isDimensionless,
  isAngularUnit,
  getUnitDimension,
  getUnitScale,
  areCompatibleUnits,
  convertUnit,
  unitConversionCoefficients,
  exactUnitConversion,
  decimalFraction,
  getExpressionDimension,
  getExpressionScale,
  parseUnitDSL,
  unitSymbols,
  convertCompoundUnit,
  findNamedUnit,
  logarithmicExponent,
  compatibleUnitKinds,
  isTemperatureInterval,
  differenceUnit,
  unitCancellationKey,
  flattenUnitFactors,
  cancelUnitFactors,
  unitExpressionFromFactors,
} from '../numerics/unit-data.js';
