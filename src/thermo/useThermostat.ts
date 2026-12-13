import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'
import { applyPatch, fetchThermostat, type HouseSeed, type Thermostat, type ThermostatPatch, updateThermostat } from './api'

/**
 * The thermostat for a house, and a way to change it. A change shows at once
 * and is then confirmed by the (pretend) backend; if that fails it is undone.
 */
export function useThermostat(seed: HouseSeed) {
  const client = useQueryClient()
  const members = seed.members.map(member => `${member.id}:${member.displayName}`).join('|')
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the seed is rebuilt every render; its contents are what matter
  const stable = useMemo(() => seed, [seed.householdId, members])
  const key = useMemo(() => ['thermostat', stable.householdId, members] as const, [stable.householdId, members])

  const query = useQuery({
    queryKey: key,
    queryFn: () => fetchThermostat(stable),
    // The house keeps warming and cooling whether or not anyone touches it.
    refetchInterval: 4000,
    staleTime: Infinity,
    refetchOnWindowFocus: true,
  })

  const mutation = useMutation({
    mutationKey: ['thermostat', 'set'],
    mutationFn: (patch: ThermostatPatch) => updateThermostat(stable, patch),
    onMutate: async patch => {
      await client.cancelQueries({ queryKey: key })
      const before = client.getQueryData<Thermostat>(key)
      if (before) client.setQueryData<Thermostat>(key, applyPatch(before, patch, Date.now()))
      return { before }
    },
    onError: (_error, _patch, context) => {
      if (context?.before) client.setQueryData(key, context.before)
    },
    onSuccess: saved => {
      // While other changes are still on their way, their own answers will be newer than this one.
      if (client.isMutating({ mutationKey: ['thermostat', 'set'] }) <= 1) client.setQueryData(key, saved)
    },
  })

  const { mutate } = mutation
  const set = useCallback((patch: ThermostatPatch) => mutate(patch), [mutate])
  return { thermostat: query.data, loading: query.isPending, failed: query.isError || mutation.isError, saving: mutation.isPending, set }
}
