import {sharedDatabases} from '../../src/sync/environment.ts'

const day = 86_400_000
const metrics = ['reads', 'writes', 'updates']
const empty = () => ({reads:0, writes:0, updates:0})
const limits = Object.freeze({reads:50_000, writes:40_000, updates:50_000})
const databases = Object.values(sharedDatabases)
const nonnegative = value => Number.isSafeInteger(value) && value >= 0

export function createSharedQuota({allowances = limits, now = Date.now} = {}) {
  const caps = Object.fromEntries(metrics.map(key => [key, allowances[key]]))
  if (metrics.some(key => !nonnegative(caps[key]) || caps[key] === 0 || caps[key] > limits[key]))
    throw Error('Invalid quota allowances')

  let start = -1
  let usage
  let observed
  let paused

  function roll() {
    const time = now()
    if (!nonnegative(time)) throw Error('Invalid quota clock')
    const utcDay = time - time % day
    if (utcDay <= start) return
    start = utcDay
    usage = empty()
    observed = new Map()
    paused = false
  }

  function units(database, amounts) {
    if (!databases.includes(database) || !amounts || Object.keys(amounts).some(key => !metrics.includes(key)))
      throw Error('Invalid quota usage')
    const values = {...empty(), ...amounts}
    if (metrics.some(key => !nonnegative(values[key]))) throw Error('Invalid quota usage')
    return values
  }

  function totals() {
    const combined = {...usage}
    for (const report of observed.values()) {
      for (const key of metrics) combined[key] = Math.min(Number.MAX_SAFE_INTEGER, combined[key] + report[key])
    }
    return combined
  }

  function exceedsBudget(values) {
    const total = totals()
    return metrics.some(key => total[key] >= caps[key] || values[key] > caps[key] - total[key])
  }

  return Object.freeze({
    charge(database, amounts) {
      roll()
      const values = units(database, amounts)
      if (paused || exceedsBudget(values)) {
        paused = true
        return false
      }
      for (const key of metrics) usage[key] += values[key]
      return true
    },
    // Cumulative usage from trusted external producers excluded from charge().
    // The caller supplies a UTC bucket. Repeated or out-of-order reports cannot lower usage.
    observe(database, utcDay, amounts) {
      roll()
      const values = units(database, amounts)
      if (utcDay !== start) return false
      const prior = observed.get(database) ?? empty()
      for (const key of metrics) values[key] = Math.max(prior[key], values[key])
      observed.set(database, values)
      return true
    },
    pause() {
      roll()
      paused = true
    },
    diagnostic() {
      roll()
      const used = totals()
      const ratio = Math.max(...metrics.map(key => used[key] / caps[key]))
      const level = paused || ratio >= 1 ? 'exhausted' : ratio >= 0.9 ? '90%' : ratio >= 0.7 ? '70%' : 'available'
      return {level, used, limits:{...caps}, windowStart:start, resetAt:start + day}
    },
  })
}

// Both emulator services share this process-local group budget.
export const emulatorQuota = createSharedQuota()
