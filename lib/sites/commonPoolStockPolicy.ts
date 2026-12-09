/** Shared defaults; the locked database policy is authoritative at runtime. */
export const COMMON_POOL_DEFAULT_TARGET_FREE_SLOTS = 50;
export const COMMON_POOL_MINIMUM_FREE_READY = 10;
/** Upper validation bound; the private SQL policy selects the operational limit. */
export const COMMON_POOL_MAX_PARALLEL = 32;
export const COMMON_POOL_DEFAULT_AUTHORITY_MAX_PARALLEL = 1;
export type CommonPoolStockPolicy = { targetFreeSlots: number; minimumFreeReady: number; globalMaxParallel: number };
export function isCommonPoolStockPolicy(value: unknown): value is CommonPoolStockPolicy {
  if (!value || typeof value !== "object") return false;
  const p = value as Partial<CommonPoolStockPolicy>;
  return Number.isSafeInteger(p.targetFreeSlots) && p.targetFreeSlots! >= COMMON_POOL_DEFAULT_TARGET_FREE_SLOTS && p.targetFreeSlots! <= 1000
    && Number.isSafeInteger(p.minimumFreeReady) && p.minimumFreeReady! >= COMMON_POOL_MINIMUM_FREE_READY && p.minimumFreeReady! <= p.targetFreeSlots!
    && Number.isSafeInteger(p.globalMaxParallel) && p.globalMaxParallel! >= 1 && p.globalMaxParallel! <= COMMON_POOL_MAX_PARALLEL;
}
