import { getSalesOrderBatQuantity } from '../shared/sales-order-shipping-policy.mjs'

function cleanString(value) {
  return String(value ?? '').trim()
}

export function normalizeSalesOrderItemType(value) {
  const itemType = cleanString(value).toLowerCase()
  if (itemType === 'shirt') return 'shirt'
  if (['misc', 'miscellaneous', 'miscellaneous product'].includes(itemType)) return 'misc'
  return 'bat'
}

// The third engraving belongs to a single bat line, never to the order as a whole.
export function salesLineThirdEngraving(line = {}) {
  if (!line || normalizeSalesOrderItemType(line.itemType) !== 'bat' || line.thirdEngravingEnabled === false) return ''
  return typeof line.thirdEngraving === 'string' ? line.thirdEngraving.trim() : ''
}

export function getSalesOrderProductionQuantity(payload = {}) {
  return getSalesOrderBatQuantity(payload.lines)
}
