import { slotsFor } from '../lib/driveway'
import type { AppSnapshot } from '../types'

/**
 * The car an exit is for when you do not pick one: your car in the driveway, or
 * else your first car. The Driveway page and the New menu both start from this.
 */
export function myCar(data: Pick<AppSnapshot, 'drivewaySlots' | 'vehicles' | 'household'>, memberId: string, slots = slotsFor(data)) {
  const mine = data.vehicles.filter(vehicle => vehicle.ownerMemberId === memberId)
  return mine.find(vehicle => slots.some(slot => slot.vehicleId === vehicle.id)) ?? mine[0]
}
