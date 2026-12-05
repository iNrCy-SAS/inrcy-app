/** Existing provider fixtures have no external lock service. The real lock's
 * distributed semantics are covered separately with its injected fake Redis. */
export const tokenRefreshLockFixture = {
  INTEGRATION_TOKEN_REFRESH_REQUEST_TIMEOUT_MS: 30_000,
  async withIntegrationTokenRefreshLock<T>(_identity: unknown, work: (guard: { assertOwned(): Promise<void> }) => Promise<T>): Promise<T> {
    return work({ assertOwned: async () => {} });
  },
};
