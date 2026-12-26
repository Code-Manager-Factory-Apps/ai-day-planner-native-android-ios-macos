import { describe, expect, it } from 'vitest'
import { CONTRACT_VERSION, sampleDayRecordV1 } from './contracts'

describe('shared wire contract fixtures', () => {
  it('uses the current contract version on durable records', () => {
    expect(sampleDayRecordV1.contractVersion).toBe(CONTRACT_VERSION)
    expect(sampleDayRecordV1.plan.date).toBe(sampleDayRecordV1.id)
  })

  it('accounts for every sample item as scheduled or unscheduled', () => {
    const accounted = new Set([
      ...sampleDayRecordV1.plan.blocks.flatMap((block) => block.itemId ? [block.itemId] : []),
      ...sampleDayRecordV1.plan.unscheduled.map((item) => item.itemId),
    ])
    expect(sampleDayRecordV1.plan.items.every((item) => accounted.has(item.id))).toBe(true)
  })
})
