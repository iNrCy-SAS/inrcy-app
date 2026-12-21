export const widgetFonts = ["sans", "serif", "rounded", "neo"] as const;
export type WidgetFont = typeof widgetFonts[number];
export const supportsWidgetFont = (version: string | undefined) =>
  typeof version === "string" && /^1\.(?:[2-9]|[1-9]\d)\.\d{1,3}$/u.test(version);

export const supportsExtendedWidgets = (version?: string) =>
  typeof version === "string" && /^1\.(?:[3-9]|[1-9]\d)\.\d{1,3}$/u.test(version);

// Only static class names from this table may enter the preview stylesheet.
// Keep in sync with INRCY_Appearance. The link destination, icons, numbers,
// images, prices and controls are never editable style properties.
const tabs = { text: ".elementor-tab-title,.elementor-tab-content", surface: ".elementor-tab-title,.elementor-tab-content" };
const reviews = { text: ".elementor-testimonial__text,.elementor-testimonial__name,.elementor-testimonial__title",
  surface: ".elementor-testimonial" };
export const widgetProfiles = {
  button: { text: ".elementor-button-text", surface: ".elementor-button", align: ".elementor-button-wrapper" },
  "icon-list": { text: ".elementor-icon-list-text", surface: ".elementor-icon-list-items",
    justify: ".elementor-icon-list-item,.elementor-icon-list-item>a" },
  testimonial: { text: ".elementor-testimonial-content,.elementor-testimonial-name,.elementor-testimonial-job", surface: ".elementor-testimonial-wrapper" },
  "call-to-action": { text: ".elementor-cta__title,.elementor-cta__description,.elementor-cta__button", surface: ".elementor-cta__content,.elementor-cta__button",
    align: ".elementor-cta__content,.elementor-cta__button-wrapper" },
  alert: { text: ".elementor-alert-title,.elementor-alert-description", surface: ".elementor-alert" },
  counter: { text: ".elementor-counter-title", surface: ".elementor-counter-title" },
  "flip-box": { text: ".elementor-flip-box__layer__title,.elementor-flip-box__layer__description,.elementor-flip-box__button",
    surface: ".elementor-flip-box__layer__inner,.elementor-flip-box__button", align: ".elementor-flip-box__layer__inner" },
  tabs, accordion: tabs, toggle: tabs,
  "testimonial-carousel": reviews, reviews,
  "price-list": { text: ".elementor-price-list-title,.elementor-price-list-description", surface: ".elementor-price-list-text" },
  slides: { text: ".elementor-slide-heading,.elementor-slide-description,.elementor-slide-button",
    surface: ".swiper-slide-contents,.elementor-slide-button", align: ".swiper-slide-contents" },
  progress: { text: ".elementor-title,.elementor-progress-text", surface: ".elementor-title,.elementor-progress-text" },
  divider: { text: ".elementor-divider__text", surface: ".elementor-divider__text" },
  "star-rating": { text: ".elementor-star-rating__title", surface: ".elementor-star-rating__title" },
};

const classicFields: Record<string, readonly string[]> = {
  heading: ["title"], "text-editor": ["editor"], "icon-box": ["title_text", "description_text"], "image-box": ["title_text", "description_text"],
};
const tabFields = ["tab_title", "tab_content"], reviewFields = ["content", "name", "title"];
const additionalFields: Record<keyof typeof widgetProfiles, readonly string[]> = {
  button: ["text"], "icon-list": ["text"], testimonial: ["testimonial_content", "testimonial_name", "testimonial_job"],
  "call-to-action": ["title", "description", "button"], alert: ["alert_title", "alert_description"], counter: ["title"],
  "flip-box": ["title_text_a", "description_text_a", "title_text_b", "description_text_b", "button_text"],
  tabs: tabFields, accordion: tabFields, toggle: tabFields, "testimonial-carousel": reviewFields, reviews: reviewFields,
  "price-list": ["title", "description"], slides: ["heading", "description", "button_text"],
  progress: ["title", "inner_text"], divider: ["text"], "star-rating": ["title"],
};
const repeaters = new Set(["icon-list", "tabs", "accordion", "toggle", "testimonial-carousel", "reviews", "price-list", "slides"]);

/** Before 1.3, Elementor did not report the widget type. Keep those four
 * original field names available without inferring a new type from a label. */
export function styleWidgetId(key: string, version?: string, widgetType?: string) {
  if (typeof key !== "string" || (widgetType !== undefined && typeof widgetType !== "string")) return;
  const match = /^([a-zA-Z0-9_-]{1,64}):([a-z_]+?)(?:__([a-zA-Z0-9_-]{1,32}))?:(?:0|[1-9]\d{0,3})$/u.exec(key);
  if (!match || Object.hasOwn(Object.prototype, match[1])) return;
  const [, id, field, row] = match;
  if (widgetType === undefined) {
    if (!row && ["title", "editor", "title_text", "description_text"].includes(field)) return id;
    return;
  }
  if (Object.hasOwn(classicFields, widgetType)) return !row && classicFields[widgetType].includes(field) ? id : undefined;
  if (!supportsExtendedWidgets(version) || !Object.hasOwn(additionalFields, widgetType) || repeaters.has(widgetType) !== !!row) return;
  if (additionalFields[widgetType as keyof typeof widgetProfiles].includes(field)) return id;
}

// Browser-safe. Only these individual values can enter the Elementor preview
// or a confirmed request. An empty object never means "restore the theme".
export type WidgetStyle = {
  color?: string;
  background?: string;
  fontSize?: number;
  align?: "left" | "center" | "right";
  lineHeight?: number;
  font?: WidgetFont;
};
export type WordPressAppearance = { version: 1; revision: string; values: Record<string, WidgetStyle>; canUndo: boolean };

const properties = ["color", "background", "fontSize", "align", "lineHeight", "font"] as const;

export function parseWidgetStyle(value: unknown): WidgetStyle | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const keys = Object.keys(value);
  if (!keys.length || keys.some(key => !properties.some(name => name === key))) return null;
  const source = value as Record<string, unknown>, style: WidgetStyle = {};
  // Always return canonical key order for equality checks and review receipts.
  for (const property of properties) {
    if (!Object.hasOwn(source, property)) continue;
    const item = source[property];
    if (property === "color" || property === "background") {
      if (typeof item !== "string" || !/^#[a-fA-F0-9]{6}$/u.test(item)) return null;
      style[property] = item.toLowerCase();
    } else if (property === "align") {
      if (item !== "left" && item !== "center" && item !== "right") return null;
      style.align = item;
    } else if (property === "font") {
      const preset = widgetFonts.find(font => font === item);
      if (!preset) return null;
      style.font = preset;
    } else {
      const [min, max] = property === "fontSize" ? [12, 96] : [100, 220];
      if (typeof item !== "number" || !Number.isInteger(item) || item < min || item > max) return null;
      style[property] = item;
    }
  }
  return style;
}
