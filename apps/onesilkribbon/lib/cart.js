import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { addFabricLengths, isFabricLength } from './fabric'
import { cartSubtotalPence } from './pricing'

export const basketQuantityLimit = (stockQty, unit) =>
  (unit === 'm' ? isFabricLength(stockQty) : Number.isSafeInteger(stockQty)) && stockQty >= 0 ? stockQty : 99
export const basketItemCount = items => items.reduce((total, item) => total + (item.unit === 'm' ? 1 : item.qty), 0)

// Storage can be unavailable (blocked/private mode) or hold corrupt JSON.
// Never let that reject hydration: fall back to an empty basket so the
// persist middleware still completes and notifies hydration listeners.
const safeCartStorage = {
  getItem: (name) => {
    try {
      const raw = globalThis.localStorage?.getItem(name)
      if (!raw) return null
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === 'object' ? parsed : null
    } catch { return null }
  },
  setItem: (name, value) => {
    try { globalThis.localStorage?.setItem(name, JSON.stringify(value)) } catch {}
  },
  removeItem: (name) => {
    try { globalThis.localStorage?.removeItem(name) } catch {}
  },
}

export const useCart = create(
  persist(
    (set, get) => ({
      items: [],
      isOpen: false,

      closeCart:  () => set({ isOpen: false }),
      toggleCart: () => set(s => ({ isOpen: !s.isOpen })),

      addItem: (item, { openDrawer = true } = {}) => {
        const items = get().items
        const existing = items.find(i => i.skuId === item.skuId)
        const stockQty = item.stockQty ?? existing?.stockQty
        const unit = existing?.unit ?? item.unit
        const fabric = unit === 'm'
        const qty = fabric ? addFabricLengths(existing?.qty || 0, item.qty) : (existing?.qty ?? 0) + item.qty
        if (item.qty < 1 || (fabric ? !isFabricLength(item.qty) : !Number.isSafeInteger(item.qty))) return false
        if (qty < 1 || qty > basketQuantityLimit(stockQty, unit)) return false
        const nextItems = existing
          ? items.map(i => i.skuId === item.skuId ? { ...i, ...item, stockQty, qty, unit, href: item.href || i.href } : i)
          : [...items, item]
        set(openDrawer ? { items: nextItems, isOpen: true } : { items: nextItems })
        return true
      },

      removeItem: (skuId) =>
        set(s => ({ items: s.items.filter(i => i.skuId !== skuId) })),

      updateQty: (skuId, qty) => {
        const item = get().items.find(entry => entry.skuId === skuId)
        if (!item) return
        if (item.unit === 'm') {
          if (!isFabricLength(qty) || qty < 1) return
        } else {
          if (!Number.isSafeInteger(qty)) return
          if (qty < 1) return get().removeItem(skuId)
        }
        set(s => ({ items: s.items.map(i =>
          i.skuId === skuId && (qty < i.qty || qty <= basketQuantityLimit(i.stockQty, i.unit)) ? { ...i, qty } : i
        )}))
      },

      clearCart: () => set({ items: [], isOpen: false }),

      getItemCount: () => basketItemCount(get().items),
      getSubtotal:  () => cartSubtotalPence(get().items) / 100,
    }),
    {
      name: 'osr-cart', version: 1,
      storage: safeCartStorage,
      // Accept older/corrupt version tags instead of failing hydration.
      migrate: saved => saved,
      // Restore only after React's first render so saved items cannot change
      // the server-rendered basket count during hydration.
      skipHydration: true,
      partialize: state => ({ items: state.items }),
      merge: (saved, current) => {
        if (!Array.isArray(saved?.items)) return current
        const validItems = saved.items.filter(item => {
          if (!item || typeof item !== 'object' || typeof item.skuId !== 'string' || !item.skuId.trim()) return false
          const price = Number(item.price)
          if (!Number.isFinite(price) || price < 0) return false
          const qty = Number(item.qty)
          if (!Number.isFinite(qty) || qty < 1) return false
          return item.unit === 'm' ? isFabricLength(qty) : Number.isSafeInteger(qty)
        })
        return { ...current, items: validItems }
      },
    }
  )
)
