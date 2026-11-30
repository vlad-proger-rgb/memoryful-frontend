import type { PiniaPluginContext, StateTree } from 'pinia'

const DEVICE_STORES = new Set(['ui', 'featureFlags'])

const resets = new Set<() => void>()

export function signOutResetPlugin({ store }: PiniaPluginContext) {
  if (DEVICE_STORES.has(store.$id)) return
  const initial = JSON.stringify(store.$state)
  resets.add(() => {
    const fresh = JSON.parse(initial) as StateTree
    store.$patch((state) => Object.assign(state, fresh))
  })
}

export function resetUserStores() {
  resets.forEach((reset) => reset())
}
