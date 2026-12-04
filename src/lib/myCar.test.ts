import { describe, expect, it } from 'vitest'
import type { AppSnapshot, DrivewaySlot, Vehicle } from '../types'
import { myCar } from './driveway'

const car = (id: string, ownerMemberId: string): Vehicle => ({ id, ownerMemberId, label: id, color: '#333333' })
const slot = (id: string, vehicleId?: string): DrivewaySlot => ({ id, x: 0, y: 0, width: 1, height: 1, kind: 'driveway', vehicleId })
const house = (vehicles: Vehicle[], slots: DrivewaySlot[]) =>
  ({ vehicles, drivewaySlots: slots, household: {} }) as unknown as Pick<AppSnapshot, 'drivewaySlots' | 'vehicles' | 'household'>

describe('myCar', () => {
  it('prefers your car in the driveway over your first car', () => {
    const data = house([car('hatch', 'me'), car('truck', 'me'), car('civic', 'liam')], [slot('a', 'civic'), slot('b', 'truck')])
    expect(myCar(data, 'me')?.id).toBe('truck')
  })

  it('falls back to your first car when none is parked, and to nothing when you have none', () => {
    const data = house([car('civic', 'liam'), car('hatch', 'me'), car('truck', 'me')], [slot('a', 'civic'), slot('b')])
    expect(myCar(data, 'me')?.id).toBe('hatch')
    expect(myCar(data, 'noah')).toBeUndefined()
  })
})
