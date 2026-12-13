/** A Premium contract grants access only after the Sites pilot has been explicitly released. */
export function siteProfessionalRolloutEnabled() {
  return process.env.INRCY_SITE_RELEASE_AUDIENCE === "professional" &&
    process.env.INRCY_SITE_PREMIUM_ENABLED === "true";
}
