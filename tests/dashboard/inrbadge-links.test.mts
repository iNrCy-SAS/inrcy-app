import assert from "node:assert/strict";
import test from "node:test";
import { INR_BADGE_LINK_ICONS, MAX_BADGE_LINKS, parseInrBadgeLinks, visibleInrBadgeLinks } from "../../lib/inrBadgeLinks.ts";

const shop = { icon: "shop", label: "Boutique", url: "https://example.com/products/?b=2&a=1#detail", enabled: true };
const whatsApp = { icon: "whatsapp", label: "WhatsApp", url: "+33 6 00 00 00 01", enabled: true };

test("Badge shortcuts preserve deep links and accept international WhatsApp numbers", () => {
  const links = parseInrBadgeLinks([shop, whatsApp, { ...shop, icon: "telegram", url: "t.me/salon" }]);
  assert.deepEqual(links, [shop, { ...whatsApp, url: "https://wa.me/33600000001" }, { ...shop, icon: "telegram", url: "https://t.me/salon" }]);
  assert.deepEqual(parseInrBadgeLinks(links), links);
  for (const icon of INR_BADGE_LINK_ICONS) {
    const url = icon === "whatsapp" ? "https://chat.whatsapp.com/example" : icon === "telegram" ? "https://t.me/salon"
      : icon === "paypal" ? "https://paypal.me/example" : shop.url;
    assert.deepEqual(parseInrBadgeLinks([{ ...shop, icon, url }]), [{ ...shop, icon, url }]);
  }
});

test("Badge shortcuts reject unsafe destinations, unknown icons, forged switches and duplicates", () => {
  for (const url of ["", "javascript:alert(1)", "data:text/html,test", "https://login:pw@example.com", "example.com@evil.com",
    "/path", "//example.com", "http://example.com", "https://localhost", "https://127.1", "https://[::1]",
    "https://192.168.10.1", "https://example.com\\@evil.com", "https://example.com/\nabc", "https://example.com/" + "a".repeat(2050)]) {
    assert.equal(parseInrBadgeLinks([{ ...shop, url }]), null, url);
  }
  for (const item of [{ ...shop, icon: "../custom" }, { ...shop, icon: "whatsapp" }, { ...shop, icon: "telegram" }, { ...shop, icon: "paypal" },
    { ...whatsApp, url: "https://wa.me.example.com/123" }, { ...whatsApp, url: "+331" },
    { ...shop, enabled: "true" }, { ...shop, label: "   " }, { ...shop, label: "a\u202eb" },
    { ...shop, label: "a".repeat(41) }, { ...shop, html: "<svg/>" }]) {
    assert.equal(parseInrBadgeLinks([item]), null);
  }
  assert.equal(parseInrBadgeLinks([whatsApp, { ...shop, url: "https://wa.me/33600000001" }]), null);
  assert.equal(parseInrBadgeLinks(Array.from({ length: MAX_BADGE_LINKS + 1 }, (_, i) => ({ ...shop, url: "example.com/" + i }))), null);
});

test("Public Badge links are opt-in per item and reserved to Premium even after a downgrade", () => {
  const stored = [shop, { ...whatsApp, enabled: false }];
  assert.deepEqual(visibleInrBadgeLinks(stored, "basic"), []);
  assert.deepEqual(visibleInrBadgeLinks(stored, "standard"), []);
  assert.deepEqual(visibleInrBadgeLinks(stored, "premium"), [shop]);
  assert.deepEqual(visibleInrBadgeLinks(undefined, "premium"), []);
  assert.deepEqual(visibleInrBadgeLinks([{ ...shop, enabled: null }], "premium"), []);
  assert.equal(stored.length, 2);
});
