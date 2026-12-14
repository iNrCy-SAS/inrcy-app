// The same immutable stylesheet and token maps are packaged in the WordPress ZIP.
// Browser and WordPress interpolate only exact enums and validated hex colors.
export const designOptions = {
  font: { sans: "system-ui,sans-serif", serif: 'Georgia,serif', rounded: '"Trebuchet MS",system-ui,sans-serif', neo: '"Arial Narrow",Arial,sans-serif' },
  scale: { compact: "clamp(1.95rem,3.8vw,3rem)", normal: "clamp(2.15rem,4.7vw,4rem)", bold: "clamp(2.5rem,5.6vw,5.25rem)" },
  rhythm: { compact: "1.25rem", normal: "2.5rem", airy: "4rem" },
  radius: { square: "0px", soft: "12px", round: "28px" },
  depth: { flat: "none", lifted: "0 12px 36px color-mix(in srgb,var(--inr-ink) 12%,transparent)" },
  button: { solid: "var(--inr-accent)", outline: "var(--inr-paper)" }
} as const;
export type Design = {paper:string; ink:string; accent:string} & {[P in keyof typeof designOptions]:keyof typeof designOptions[P]};
export type DesignSlot = {revision:string; current:Design|null; previous:Design|null; canUndo:boolean};
export type WordPressDesignState = {page:DesignSlot; site:DesignSlot; canSite:boolean; canPage:boolean};
export const palettes:Design[] = [
  {paper:"#faf8f2",ink:"#152b25",accent:"#8a452c",font:"serif",scale:"bold",rhythm:"airy",radius:"soft",depth:"flat",button:"solid"},
  {paper:"#f7f9ff",ink:"#121e40",accent:"#3546ba",font:"sans",scale:"normal",rhythm:"normal",radius:"round",depth:"lifted",button:"solid"},
  {paper:"#111725",ink:"#f4f4fa",accent:"#67e8cc",font:"neo",scale:"bold",rhythm:"airy",radius:"square",depth:"flat",button:"outline"},
];
export function contrast(a:string,b:string) {
  function luminance(color:string) {
    return [1,3,5].reduce((y,pos,i)=>{
      const x = parseInt(color.slice(pos,pos+2),16) / 255;
      return y + [0.2126,0.7152,0.0722][i]*(x<=0.04045 ? x/12.92 : ((x+0.055)/1.055)**2.4);
    },0);
  }
  const x=luminance(a),y=luminance(b);
  return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);
}
const colors = ["paper","ink","accent"] as const;
export const optionKeys = Object.keys(designOptions) as (keyof typeof designOptions)[];
export function parseDesign(value:unknown):Design|null {
  if (!value || typeof value!=="object" || Array.isArray(value) || Object.keys(value).length !== colors.length+optionKeys.length) return null;
  const input=value as Design;
  if (colors.some(key=>typeof input[key]!=="string" || !/^#[a-fA-F0-9]{6}$/u.test(input[key]))
    || optionKeys.some(key=>typeof input[key]!=="string" || !Object.hasOwn(designOptions[key],input[key]))
    || contrast(input.paper,input.ink)<4.5 || contrast(input.paper,input.accent)<4.5) return null;
  return Object.fromEntries([...colors,...optionKeys].map(key=>[key,input[key]])) as Design;
}
export function readDesignState(input:unknown):WordPressDesignState|undefined {
  const data = input as WordPressDesignState & {version:number};
  if (data?.version!==1 || typeof data.canSite!=="boolean" || typeof data.canPage!=="boolean") return;
  const parseSlot=(slot:DesignSlot)=>{
    if (typeof slot?.revision!=="string" || !/^[a-f0-9]{64}$/u.test(slot.revision) || typeof slot.canUndo!=="boolean") return;
    const current=parseDesign(slot.current),previous=parseDesign(slot.previous);
    if (!current && slot.current!==null || !previous && slot.previous!==null) return;
    return {revision:slot.revision,canUndo:slot.canUndo,current,previous};
  };
  const page=parseSlot(data.page),site=parseSlot(data.site);
  if (page && site) return {page,site,canSite:data.canSite,canPage:data.canPage};
}
export function sameDesign(a: Design|null,b:Design|null) {
  return JSON.stringify(parseDesign(a))===JSON.stringify(parseDesign(b));
}

export const themeCss = `
body:not(.wp-admin) {
  --inr-ink:%%ink%%;--inr-paper:%%paper%%;--inr-accent:%%accent%%;--inr-title:%%font%%;--inr-size:%%scale%%;
  --inr-space:%%rhythm%%;--inr-radius:%%radius%%;--inr-shadow:%%depth%%;
  --inr-btn:%%button%%;--inr-label:%%label%%;
  background-color:var(--inr-paper)!important;color:var(--inr-ink)!important;
}
body :is(.site-content,.wp-site-blocks,main,.entry-content,.wp-block-post-content,.elementor[data-elementor-type="wp-page"],.elementor[data-elementor-type="wp-post"]) {
  background-color:var(--inr-paper)!important;color:var(--inr-ink)!important;
}
body :is(.site-header,.main-header-bar,.site-footer,header.wp-block-template-part,footer.wp-block-template-part) {
  background-color:var(--inr-paper)!important;color:var(--inr-ink)!important;
}
body :is(.site-header,.main-header-bar,.site-footer,.wp-block-navigation,.elementor-nav-menu) a:not(.elementor-button,.wp-block-button__link) {
  color:var(--inr-ink)!important;font-family:system-ui,sans-serif!important;font-weight:600!important;
}
body :is(main,.site-content,.entry-content,.wp-block-post-content,.elementor) :is(h1,h2,h3,h4,h5,h6,.elementor-heading-title,.wp-block-heading) {
  font-family:var(--inr-title)!important;font-weight:700!important;line-height:1.12!important;
  letter-spacing:-.028em!important;text-wrap:balance;overflow-wrap:anywhere;
}
body :is(main,.site-content,.entry-content,.wp-block-post-content,.elementor) :is(h1,h2,h3,h4,h5,h6,.elementor-heading-title,p,li,blockquote):not(.has-background *, .wp-block-cover *,[style*="background-image"] *, .elementor-button *) {
  color:var(--inr-ink)!important;
}
body :is(main,.site-content,.entry-content,.elementor) h1 {font-size:var(--inr-size)!important}
body :is(main,.site-content,.entry-content,.elementor) h2 {font-size:max(1.65rem,calc(var(--inr-size) * .69))!important}
body :is(main,.site-content,.entry-content,.elementor) h3 {font-size:clamp(1.25rem,2.1vw,1.75rem)!important}
body :is(main,.site-content,.entry-content,.elementor) :is(p,li:not(.menu-item)) {
  line-height:1.68!important;font-family:system-ui,sans-serif!important;font-size:clamp(1rem,1.1vw,1.15rem)!important;
}
body :is(main,.entry-content,.elementor) :is(p,li:not(.menu-item)) a:not([class*="button"]) {color:var(--inr-accent)!important;text-underline-offset:.18em}
body :is(.wp-block-button__link,.elementor-button,.wp-element-button,.wp-block-read-more,.ast-button) {
  box-sizing:border-box!important;display:inline-flex!important;align-items:center;justify-content:center;min-height:44px;
  background:var(--inr-btn)!important;color:var(--inr-label)!important;border:2px solid var(--inr-accent)!important;
  padding:.8em 1.45em!important;border-radius:var(--inr-radius)!important;box-shadow:var(--inr-shadow)!important;
  font:650 1rem/1.3 system-ui,sans-serif!important;text-decoration:none!important;letter-spacing:0!important;
}
body .elementor-button .elementor-button-text{color:inherit!important}
body :is(.wp-block-button__link,.elementor-button,.wp-element-button,.ast-button):hover{filter:brightness(.93)}
body :is(.wp-block-image,.elementor-widget-image,.wp-post-image,.post-thumbnail) img,body img.wp-post-image {
  border-radius:var(--inr-radius)!important;box-shadow:var(--inr-shadow)!important;
}
body :is(.elementor-widget-icon-box,.elementor-widget-image-box,.wp-block-column.has-background,.wp-block-post-template>li) {
  border-radius:var(--inr-radius)!important;box-shadow:var(--inr-shadow)!important;
  padding:clamp(1rem,calc(var(--inr-space) * .64),2rem)!important;
  background-color:color-mix(in srgb,var(--inr-accent) 6%,var(--inr-paper))!important;
}
body :is(.wp-block-post-content,.entry-content,.elementor[data-elementor-type="wp-page"],.elementor[data-elementor-type="wp-post"]) > :is(.e-con,.elementor-section,.wp-block-group,.wp-block-columns):not(.elementor-sticky) {
  padding-block:var(--inr-space)!important;
}
body :is(main,.entry-content,.elementor) blockquote {border-inline-start:4px solid var(--inr-accent)!important;padding-inline-start:1.25rem}
@media (max-width:767px) {
  body:not(.wp-admin){--inr-space:min(%%rhythm%%,1.6rem);--inr-size:clamp(1.8rem,8vw,2.65rem)}
  body :is(.elementor-widget-icon-box,.elementor-widget-image-box,.wp-block-column.has-background){padding:1rem!important}
}
`;
export function designCss(input:Design) {
  const design=parseDesign(input);
  if (!design) return "";
  const tokens:Record<string,string> = {...design,label:design.button==="solid" ? "var(--inr-paper)" : "var(--inr-accent)"};
  for (const key of optionKeys) tokens[key]=(designOptions[key] as Record<string,string>)[design[key]];
  return themeCss.replace(/%%([a-z]+)%%/gu,(_,key:string)=>tokens[key]);
}
