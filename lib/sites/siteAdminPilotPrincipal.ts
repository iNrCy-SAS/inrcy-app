// Existing internal credentials stay in their original schema even when the rollout is disabled.
export const SITE_ADMIN_PILOT_ACCOUNT_ID = "636340f6-2017-4b1c-b698-49b3e1c7c482";
export const isSiteAdminPilotAccount = (accountId: string) => accountId === SITE_ADMIN_PILOT_ACCOUNT_ID;
