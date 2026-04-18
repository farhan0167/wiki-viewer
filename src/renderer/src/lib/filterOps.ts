import type { FilterOp, PropertyType } from '@shared/types'

const COMMON_TAIL: FilterOp[] = ['empty', 'not-empty']

const OPS_BY_TYPE: Record<PropertyType, FilterOp[]> = {
  string: ['contains', 'not-contains', 'eq', 'neq', ...COMMON_TAIL],
  url: ['contains', 'not-contains', 'eq', 'neq', ...COMMON_TAIL],
  number: ['eq', 'neq', 'gt', 'lt', 'gte', 'lte', ...COMMON_TAIL],
  date: ['eq', 'neq', 'gt', 'lt', 'gte', 'lte', ...COMMON_TAIL],
  datetime: ['eq', 'neq', 'gt', 'lt', 'gte', 'lte', ...COMMON_TAIL],
  checkbox: ['eq', 'neq'],
  select: ['eq', 'neq', ...COMMON_TAIL],
  multiselect: ['has', 'not-has', 'contains', 'not-contains', ...COMMON_TAIL]
}

export function operatorsForType(type: PropertyType | undefined): FilterOp[] {
  if (!type) return OPS_BY_TYPE.string
  return OPS_BY_TYPE[type]
}

const OP_LABELS: Record<FilterOp, string> = {
  eq: 'is',
  neq: 'is not',
  contains: 'contains',
  'not-contains': 'does not contain',
  has: 'contains',
  'not-has': 'does not contain',
  gt: '>',
  lt: '<',
  gte: '≥',
  lte: '≤',
  empty: 'is empty',
  'not-empty': 'is not empty'
}

export function operatorLabel(op: FilterOp): string {
  return OP_LABELS[op]
}

/** Default operator when a new filter is created for a property of the given type. */
export function defaultOperatorForType(type: PropertyType | undefined): FilterOp {
  return operatorsForType(type)[0]
}

/** If the current op isn't valid for the new type, map to a sensible replacement. */
export function reconcileOperator(
  op: FilterOp,
  type: PropertyType | undefined
): FilterOp {
  const valid = operatorsForType(type)
  if (valid.includes(op)) return op
  return valid[0]
}

export function opTakesValue(op: FilterOp): boolean {
  return op !== 'empty' && op !== 'not-empty'
}
