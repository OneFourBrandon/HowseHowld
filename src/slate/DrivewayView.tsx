import { CarFront, Clock3, LogOut } from 'lucide-react'
import { DrivewayBoard } from '../components/DrivewayBoard'
import { listNames } from '../lib/chores'
import { blockingVehicles, myCar, slotsFor } from '../lib/driveway'
import { formatDateTime, timeUntil } from '../lib/utils'
import { useAppData } from '../state/AppDataContext'
import { DrivewayMini } from './charts'
import { readableOn } from './color'
import { Chip, Empty, Face, Panel } from './ui'
import { area, columnsLayout } from './layout'
import { useHouse } from './useHouse'
import { keepTime } from './words'

/** The slate layout for Driveway. The board itself and the dialogs are shared with the classic page. */
export function DrivewayView({
  onManageVehicles,
  onQuickRemove,
  onScheduleExit,
}: {
  onManageVehicles: () => void
  /** Opens the exit sheet, starting on the given car. */
  onQuickRemove: (vehicleId?: string) => void
  onScheduleExit: (vehicleId?: string) => void
}) {
  const { data } = useAppData()
  const { now, me } = useHouse()
  const slots = slotsFor(data)
  const memberById = (id?: string) => data.members.find(member => member.id === id)
  const vehicleById = (id?: string) => data.vehicles.find(vehicle => vehicle.id === id)
  const exits = [...data.departures]
    .filter(departure => vehicleById(departure.vehicleId) && memberById(departure.ownerMemberId))
    .filter(departure => new Date(departure.requiredAt).getTime() >= now)
    .sort((left, right) => left.requiredAt.localeCompare(right.requiredAt))
  const myVehicles = data.vehicles.filter(vehicle => vehicle.ownerMemberId === me.id)
  const myParked = myVehicles.find(vehicle => slots.some(slot => slot.vehicleId === vehicle.id))
  const myBlockers = (myParked ? blockingVehicles(slots, myParked.id) : [])
    .map(id => vehicleById(id))
    .filter((vehicle): vehicle is NonNullable<typeof vehicle> => Boolean(vehicle))
  const noVehicles = data.vehicles.length === 0
  // An exit from this page is for your car unless you pick another (the New menu starts on the same one).
  const myCarId = myCar(data, me.id, slots)?.id
  const state = !myVehicles.length ? 'no-car' : !myParked ? 'out' : myBlockers.length ? 'blocked' : 'clear'
  const headline = state === 'blocked'
    ? `${myBlockers.length} ${myBlockers.length === 1 ? 'car is' : 'cars are'} in your way`
    : state === 'clear' ? 'Clear path to the street'
      : state === 'out' ? 'Your car isn’t in the driveway'
        : 'Add your car to use the driveway'

  return (
    <div
      className="sl-grid sl-areas sl-enter"
      // On a desktop the board, the page's main object, takes the wide column; your way out,
      // exits and vehicles stack beside it. On a phone: your way out, the board, then the rest.
      style={columnsLayout({ left: [['side']], right: [['main']], split: 5 })}
    >
      <div className="sl-col" style={area('side')}>
      <Panel
        style={area('wayout', 1)}
        tone={state === 'blocked' ? 'brass' : state === 'clear' ? 'moss' : undefined}
        eyebrowTitle
        title="Your way out"
      >
        <div className="sl-wayout">
          <div className="min-w-0">
            <p className="text-[1.5rem] leading-tight font-[620] tracking-[-.02em] text-balance">{headline}</p>
            {state === 'blocked' && (
              <ul className="sl-rows mt-3">
                {myBlockers.map(vehicle => {
                  const owner = memberById(vehicle.ownerMemberId)
                  return (
                    <li key={vehicle.id} className="flex min-h-14 items-center gap-3 py-2">
                      {owner ? <Face member={owner} size={32} /> : <span className="sl-tile" />}
                      <span className="min-w-0 flex-1">
                        <span className="sl-cell-main">{vehicle.label} · {owner?.id === me.id ? 'You' : owner?.displayName ?? 'Unknown'}</span>
                        {vehicle.plate && <span className="sl-cell-sub sl-num">{vehicle.plate}</span>}
                      </span>
                    </li>
                  )
                })}
              </ul>
            )}
            {state === 'clear' && <p className="mt-2 text-(length:--sl-fs-meta) text-(--sl-ink-2)">Nothing is parked between {myParked?.label} and the street.</p>}
            {state === 'out' && <p className="mt-2 text-(length:--sl-fs-meta) text-(--sl-ink-2)">Tap a slot on the board to park it.</p>}
            {state === 'blocked' && <p className="mt-1 text-(length:--sl-fs-meta) text-(--sl-ink-2)">Schedule your exit and the people in the way are warned ahead of time.</p>}
            <div className="mt-5 flex flex-wrap gap-2 max-sm:[&>*]:flex-1">
              {state === 'no-car' && (
                <button type="button" className="sl-btn sl-btn-primary" onClick={onManageVehicles}>
                  <CarFront size={16} strokeWidth={1.75} /> Add your car
                </button>
              )}
              {!noVehicles && (
                <>
                  <button type="button" className={state === 'no-car' ? 'sl-btn sl-btn-secondary' : 'sl-btn sl-btn-primary'} onClick={() => onScheduleExit(myCarId)}>
                    <Clock3 size={16} strokeWidth={1.75} /> Schedule exit
                  </button>
                  <button type="button" className="sl-btn sl-btn-secondary" onClick={() => onQuickRemove(myCarId)}>
                    <LogOut size={16} strokeWidth={1.75} /> Quick remove
                  </button>
                </>
              )}
            </div>
          </div>
          {slots.length > 0 && (
            <div className="sl-wayout-lot">
              <span className="sl-street">Street</span>
              <DrivewayMini
                size="lg"
                slots={slots}
                vehicles={data.vehicles}
                members={data.members}
                mineIds={myParked ? [myParked.id] : []}
                highlightVehicleIds={myBlockers.map(vehicle => vehicle.id)}
              />
            </div>
          )}
        </div>
      </Panel>

        <Panel flush style={area('exits', 3)} title="Upcoming exits" note="Cars parked in the way are warned ahead of time">
          <div className="sl-rows pb-1.5">
            {exits.map(departure => {
              const vehicle = vehicleById(departure.vehicleId)!
              const owner = memberById(departure.ownerMemberId)!
              const parked = slots.some(slot => slot.vehicleId === vehicle.id)
              const blockers = blockingVehicles(slots, vehicle.id)
                .map(id => vehicleById(id))
                .filter((item): item is NonNullable<typeof item> => Boolean(item))
              return (
                <article key={departure.id} className="grid gap-2 px-(--sl-pad) py-3.5">
                  <div className="flex items-center gap-3">
                    <Face member={owner} size={36} />
                    <div className="min-w-0 flex-1">
                      <span className="sl-cell-main">{vehicle.label}</span>
                      <span className="sl-cell-sub">{owner.id === me.id ? 'You' : owner.displayName}{departure.sourceLabel ? ` · ${departure.sourceLabel}` : ''}</span>
                    </div>
                    <Chip tone="steel">{timeUntil(departure.requiredAt)}</Chip>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pl-12">
                    <span className="sl-num text-(length:--sl-fs-meta) font-[560] text-(--sl-ink-2)">{keepTime(formatDateTime(departure.requiredAt))}</span>
                    {!parked ? <Chip>Not parked here</Chip>
                      : !blockers.length ? <Chip tone="moss">Clear path to the street</Chip>
                        : (
                          <Chip tone="brass" wrap>
                            Has to move first: {listNames(blockers.map(blocker => {
                              const person = memberById(blocker.ownerMemberId)
                              return `${blocker.label}${person ? ` (${person.id === me.id ? 'you' : person.displayName})` : ''}`
                            }))}
                          </Chip>
                        )}
                  </div>
                </article>
              )
            })}
          </div>
          {!exits.length && (
            <Empty icon={<Clock3 size={22} strokeWidth={1.75} />} title="No exits scheduled">
              Use Schedule exit when you need a clear path out.
            </Empty>
          )}
        </Panel>

        <Panel
          flush
          style={area('vehicles', 4)}
          title="Vehicles"
          tools={!noVehicles ? <button type="button" className="sl-btn sl-btn-secondary sl-btn-sm" onClick={onManageVehicles}>Manage vehicles</button> : undefined}
        >
          <div className="sl-rows pb-1.5">
            {data.vehicles.map(vehicle => {
              const owner = memberById(vehicle.ownerMemberId)
              const slotIndex = slots.findIndex(slot => slot.vehicleId === vehicle.id)
              const slot = slots[slotIndex]
              return (
                <div className="sl-row" key={vehicle.id}>
                  <span className="sl-tile" style={{ background: vehicle.color, color: readableOn(vehicle.color) }} aria-hidden="true"><CarFront size={18} strokeWidth={1.75} /></span>
                  <div className="min-w-0">
                    <span className="sl-cell-main">{vehicle.label}</span>
                    <span className="sl-cell-sub">
                      {[vehicle.plate, owner ? (owner.id === me.id ? 'Yours' : owner.displayName) : undefined].filter(Boolean).join(' · ')}
                    </span>
                  </div>
                  {slot ? <Chip>{slot.kind === 'garage' ? 'Garage' : 'Slot'} {slotIndex + 1}</Chip> : <Chip tone="steel">Out</Chip>}
                </div>
              )
            })}
          </div>
          {noVehicles && (
            <Empty
              icon={<CarFront size={22} strokeWidth={1.75} />}
              title="No vehicles yet"
              action={<button type="button" className="sl-btn sl-btn-secondary sl-btn-sm" onClick={onManageVehicles}>Add a vehicle</button>}
            />
          )}
        </Panel>
      </div>

      <div className="sl-col" style={area('main')}>
      <Panel className="sl-embed sl-board" style={area('board', 2)}>
        <DrivewayBoard />
      </Panel>
      </div>
    </div>
  )
}
