import { SITE_TYPOGRAPHY_V2_CSS } from "./siteTypographyV2Fonts";

/** Trusted application styles only; project data never supplies CSS, fonts or external resources. */
export const SITE_STATIC_V2_LAYOUT_CSS = String.raw`
.inrcy-site-v2,.inrcy-site-v2 *{box-sizing:border-box}
.inrcy-site-v2{--site-font-body:"iNrCy Site Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;--site-font-display:"iNrCy Site Editorial",Georgia,"Times New Roman",serif;--site-edge:clamp(20px,4.2vw,72px);--site-content:1320px;--site-gap:clamp(72px,8vw,132px);--site-rule:color-mix(in srgb,var(--site-text) 20%,transparent);--site-radius:18px;position:relative;isolation:isolate;min-height:100dvh;background:var(--site-bg);color:var(--site-text);font-family:var(--site-font-body);font-size:16px;line-height:1.7;overflow-wrap:anywhere;-webkit-font-smoothing:antialiased}
.inrcy-site-v2 :where(h1,h2,h3,p,ul,ol,figure){margin:0}
.inrcy-site-v2 :where(h1,h2,h3){font-family:var(--site-font-display);font-weight:500;line-height:1.04;letter-spacing:-.025em;text-wrap:balance}
.inrcy-site-v2 h1{font-size:clamp(35px,var(--site-title-scale,11.3cqi),var(--site-title-max,78px))}
.inrcy-site-v2 h2{font-size:clamp(36px,4.3vw,66px)}
.inrcy-site-v2 h3{font-family:var(--site-font-body);font-weight:550;font-size:clamp(21px,2.1vw,30px);line-height:1.23;letter-spacing:-.02em}
.inrcy-site-v2 :where(a,summary){-webkit-tap-highlight-color:transparent}
.inrcy-site-v2 a{color:inherit;text-decoration:none}
.inrcy-site-v2 :where(a,summary,video,.inrcy-section-track):focus-visible{outline:2px solid currentColor;outline-offset:6px;border-radius:4px}
.inrcy-site-v2 :where(main,.inrcy-site-header,.inrcy-site-footer){width:min(var(--site-content),calc(100% - var(--site-edge)*2));margin-inline:auto}
.inrcy-site-v2 main:focus{outline:none}
.inrcy-site-v2 .inrcy-site-skip{position:absolute;z-index:100;left:var(--site-edge);top:12px;padding:12px 18px;background:var(--site-text);color:var(--site-bg);transform:translateY(-180%)}
.inrcy-site-v2 .inrcy-site-skip:focus{transform:none}
.inrcy-site-v2 .inrcy-site-header{position:relative;z-index:20;display:flex;align-items:center;justify-content:space-between;gap:40px;min-height:112px;border-top:5px solid var(--site-accent);border-bottom:1px solid var(--site-rule)}
.inrcy-site-v2 .inrcy-site-brand{position:relative;display:flex;align-items:center;gap:12px;max-width:38%;min-width:0;font-family:var(--site-font-body);font-size:clamp(20px,1.8vw,28px);font-weight:650;line-height:1.15;letter-spacing:-.045em;text-wrap:balance}
.inrcy-site-v2 .inrcy-site-brand-symbol{display:flex;flex:0 0 34px;width:34px;height:34px;color:var(--site-accent)}
.inrcy-site-v2 .inrcy-site-burst{display:block;width:100%;height:100%}
.inrcy-site-v2 .inrcy-site-logo{display:block;object-fit:contain;object-position:left center;width:auto;height:auto;max-width:min(200px,100%);max-height:58px}
.inrcy-site-v2 .inrcy-site-logo--footer{max-width:min(260px,100%);max-height:82px}
.inrcy-site-v2 .inrcy-site-brand[data-logo-shape]{min-height:44px;max-width:min(42%,270px);padding-block:5px}
.inrcy-site-v2 .inrcy-site-header:has(.inrcy-site-brand[data-logo-shape]):before{content:"";position:absolute;inset:0;z-index:-1;pointer-events:none;border-radius:inherit;background:linear-gradient(90deg,var(--site-logo-surface,var(--site-bg)) 0 min(13%,166px),transparent min(34%,350px))}
@media(max-width:780px){.inrcy-site-v2 .inrcy-site-header:has(.inrcy-site-brand[data-logo-shape]):before{background:linear-gradient(90deg,var(--site-logo-surface,var(--site-bg)) 0 30%,transparent 66%)}}
.inrcy-site-v2 .inrcy-site-brand[data-logo-shape="wordmark"] img{max-width:min(246px,100%);max-height:52px}
.inrcy-site-v2 .inrcy-site-brand:is([data-logo-shape="portrait"],[data-logo-shape="symbol"]) img{max-height:68px}
.inrcy-site-v2 .inrcy-site-nav ul{display:flex;align-items:center;justify-content:flex-end;gap:clamp(16px,2.2vw,36px);padding:0;list-style:none}
.inrcy-site-v2 .inrcy-site-nav a{display:block;padding-block:12px;font-size:13px;font-weight:550;line-height:1.3}
.inrcy-site-v2 .inrcy-site-nav a[aria-current]{text-decoration:underline;text-underline-offset:7px;text-decoration-thickness:2px;text-decoration-color:var(--site-accent)}
.inrcy-site-v2 .inrcy-site-nav li:last-child a{border:1px solid transparent;border-radius:100px;padding:13px 20px;white-space:nowrap;background:var(--site-accent);color:var(--site-button-text)}
.inrcy-site-v2 .inrcy-site-mobile-menu{display:none}
.inrcy-site-v2 .inrcy-site-mobile-menu>summary{display:flex;align-items:center;gap:14px;list-style:none;cursor:pointer;font-size:13px;font-weight:600;padding:14px 0}
.inrcy-site-v2 .inrcy-site-mobile-menu>summary::-webkit-details-marker{display:none}
.inrcy-site-v2 .inrcy-site-nav--mobile{position:absolute;top:calc(100% + 10px);right:0;width:min(330px,calc(100vw - var(--site-edge)*2));padding:20px 24px;border:1px solid var(--site-rule);border-radius:12px;background:var(--site-bg);color:var(--site-text);box-shadow:0 18px 45px #00000014}
.inrcy-site-v2 .inrcy-site-nav--mobile ul{display:flex;align-items:stretch;flex-direction:column;gap:0}
.inrcy-site-v2 .inrcy-site-nav--mobile a{font-size:15px;padding-block:15px;border-bottom:1px solid var(--site-rule)}
.inrcy-site-v2 .inrcy-site-nav--mobile li:last-child a{padding:15px 0;border:0;border-radius:0}
.inrcy-site-v2 .inrcy-site-header[data-nav-mode="menu"] .inrcy-site-nav--desktop{display:none}
.inrcy-site-v2 .inrcy-site-header[data-nav-mode="menu"] .inrcy-site-mobile-menu{display:block}
.inrcy-site-v2 .inrcy-site-kicker{font-family:var(--site-font-body);font-size:11px;font-weight:600;line-height:1.5;letter-spacing:.13em;text-transform:uppercase;max-width:64ch}
.inrcy-site-v2 .inrcy-site-kicker:before{content:"";display:inline-block;width:28px;height:1px;background:currentColor;vertical-align:middle;margin-right:12px}
.inrcy-site-v2 .inrcy-site-intro{position:relative;isolation:isolate;display:grid;grid-template-columns:1.12fr .88fr;align-items:center;gap:6%;padding-block:clamp(64px,7vw,112px);min-height:640px}
.inrcy-site-v2 .inrcy-site-intro[data-opening="lead"]:before{content:"";position:absolute;z-index:-1;right:0;top:7%;width:43%;height:82%;background:var(--site-tint);border-radius:50% 50% 3px 3px;pointer-events:none}
.inrcy-site-v2 .inrcy-site-intro[data-has-image="false"]:before{width:24%;height:65%;top:16%;border-radius:50%;opacity:.65;transform:none}
.inrcy-site-v2 .inrcy-site-hero-signature{position:absolute;z-index:2;right:0;bottom:30px;width:clamp(55px,7vw,100px);height:clamp(55px,7vw,100px);color:var(--site-accent);pointer-events:none;transform:rotate(-12deg)}
.inrcy-site-v2 .inrcy-site-intro-copy{position:relative;min-width:0;z-index:1;container-type:inline-size}
.inrcy-site-v2 .inrcy-site-intro h1{max-width:22ch;margin-top:22px}
.inrcy-site-v2 .inrcy-site-lead{max-width:53ch;margin-top:28px;font-size:clamp(16px,1.4vw,19px);line-height:1.75;white-space:pre-line}
.inrcy-site-v2 .inrcy-site-intro-points{display:flex;flex-wrap:wrap;gap:10px 24px;padding:0;list-style:none;margin-top:22px;font-size:13px}
.inrcy-site-v2 .inrcy-site-intro-points li{display:flex;align-items:baseline;gap:9px;padding:7px 12px;border:1px solid var(--site-rule);border-radius:100px;background:var(--site-bg);color:var(--site-text)}
.inrcy-site-v2 .inrcy-site-intro-points li:before{content:"";flex:0 0 5px;width:5px;height:5px;background:var(--site-accent);border-radius:50%}
.inrcy-site-v2 .inrcy-site-cta{display:inline-flex;align-items:center;justify-content:space-between;gap:36px;margin-top:30px;padding:15px 21px;border:1px solid transparent;border-radius:100px;background:var(--site-accent);color:var(--site-button-text);font-family:var(--site-font-body);font-size:14px;font-weight:550;line-height:1.5;max-width:100%;transition:transform .18s ease}
.inrcy-site-v2 .inrcy-site-cta svg{width:20px;height:20px;flex-shrink:0}
.inrcy-site-v2 .inrcy-site-cta:hover{transform:translateY(-2px)}
.inrcy-site-v2 .inrcy-site-art,.inrcy-site-v2 .inrcy-section-image{position:relative;min-width:0;overflow:hidden;background:var(--site-surface);border-radius:var(--site-radius);margin:0}
.inrcy-site-v2 .inrcy-site-art{aspect-ratio:4/5;min-height:0;max-height:620px;box-shadow:12px 14px 0 var(--site-tint)}
.inrcy-site-v2 .inrcy-site-art img,.inrcy-site-v2 .inrcy-section-image img{display:block;width:100%;height:100%;object-fit:cover;position:absolute;inset:0}
.inrcy-site-v2 :where(.inrcy-site-art,.inrcy-section-image) img{transition:transform .5s ease}
@media(hover:hover){.inrcy-site-v2 :where(.inrcy-site-art,.inrcy-section-image):hover img{transform:scale(1.035)}}
.inrcy-site-v2 figure[data-image-source="ai"] figcaption{position:absolute;left:12px;bottom:12px;z-index:1;background:var(--site-bg);color:var(--site-text);font-size:10px;line-height:1.4;letter-spacing:.06em;padding:6px 9px;border-radius:3px}
.inrcy-site-v2[data-image-position="top"] :where(.inrcy-site-art,.inrcy-section-image) img{object-position:center top}
.inrcy-site-v2[data-image-position="bottom"] :where(.inrcy-site-art,.inrcy-section-image) img{object-position:center bottom}
.inrcy-site-v2[data-image-frame="arch"] .inrcy-site-art{border-radius:48% 48% 10px 10px}
.inrcy-site-v2[data-image-frame="square"]{--site-radius:2px}
.inrcy-site-v2 .inrcy-site-intro[data-has-image="false"]{grid-template-columns:1fr;min-height:480px;max-width:1120px}
.inrcy-site-v2 .inrcy-site-intro[data-has-image="false"] h1{max-width:19ch}
.inrcy-site-v2 .inrcy-site-intro[data-opening="compact"]{display:block;min-height:0;padding-block:64px 58px;border-bottom:1px solid var(--site-rule);margin-bottom:10px}
.inrcy-site-v2 .inrcy-site-intro[data-opening="compact"] h1{--site-title-max:76px;max-width:22ch}
.inrcy-site-v2 .inrcy-site-intro[data-opening="compact"] .inrcy-site-lead{max-width:66ch;font-size:16px}
.inrcy-site-v2 .inrcy-site-intro[data-opening="compact"] .inrcy-site-cta{margin-top:22px}
.inrcy-site-v2 .inrcy-site-intro[data-opening="compact"] .inrcy-site-art{width:min(100%,800px);aspect-ratio:2.5;max-height:300px;margin-top:32px}
.inrcy-site-v2 .inrcy-site-intro[data-opening="compact"][data-has-image="true"]{display:grid;grid-template-columns:1.1fr .9fr;gap:6%;align-items:center;padding-block:58px 64px}
.inrcy-site-v2 .inrcy-site-intro[data-opening="compact"][data-has-image="true"] .inrcy-site-art{width:100%;aspect-ratio:4/3;max-height:360px;margin-top:0}
.inrcy-site-v2 .inrcy-site-intro[data-opening="compact"] .inrcy-site-kicker{display:inline-flex;align-items:center;padding:8px 14px;border:1px solid var(--site-rule);border-radius:100px;background:var(--site-tint);color:var(--site-tint-text)}
.inrcy-site-v2 .inrcy-site-chapters{display:flex;flex-wrap:wrap;gap:0;border-block:1px solid var(--site-rule);margin-bottom:26px}
.inrcy-site-v2 .inrcy-site-chapters a{display:flex;align-items:center;gap:18px;flex:1 1 200px;min-width:0;padding:24px 24px 24px 0;font-size:clamp(16px,1.8vw,24px);font-weight:500;line-height:1.3}
.inrcy-site-v2 .inrcy-site-chapters a+a{padding-left:24px;border-left:1px solid var(--site-rule)}
.inrcy-site-v2 .inrcy-site-chapter-number{align-self:flex-start;display:block;color:var(--site-text);font-size:11px;line-height:1.8;font-weight:600;letter-spacing:.1em}
.inrcy-site-v2 .inrcy-site-chapters svg{width:23px;height:23px;flex:0 0 23px;margin-left:auto;color:var(--site-text)}
.inrcy-site-v2 .inrcy-site-chapters a:hover{background:var(--site-tint);color:var(--site-tint-text)}
.inrcy-site-v2 .inrcy-site-area-map{margin-block:8px var(--site-gap);padding:clamp(24px,4vw,48px);border:1px solid var(--site-rule);border-top:5px solid var(--site-accent);border-radius:var(--site-radius);background:var(--site-tint);color:var(--site-tint-text)}
.inrcy-site-v2 .inrcy-area-map-heading{max-width:900px}
.inrcy-site-v2 .inrcy-area-map-heading p{max-width:65ch;margin-top:20px}
.inrcy-site-v2 .inrcy-area-map-heading .inrcy-site-kicker{margin-top:0;margin-bottom:16px}
.inrcy-site-v2 .inrcy-area-map-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:18px;margin-top:28px;padding:0;list-style:none}
.inrcy-site-v2 .inrcy-area-map-list details{min-width:0;background:var(--site-bg);color:var(--site-text);border:1px solid var(--site-rule);border-radius:12px;overflow:hidden}
.inrcy-site-v2 .inrcy-area-map-list summary{display:flex;align-items:center;gap:16px;list-style:none;padding:22px;font-size:19px;font-weight:600;line-height:1.35;cursor:pointer}
.inrcy-site-v2 .inrcy-area-map-list summary::-webkit-details-marker{display:none}
.inrcy-site-v2 .inrcy-area-map-list summary>span:first-child{font-size:11px;letter-spacing:.08em;font-weight:500;flex:0 0 20px}
.inrcy-site-v2 .inrcy-area-map-list summary>span:last-child{margin-left:auto;font-size:25px;font-weight:400;line-height:1;flex:0 0 20px;transition:transform .18s ease}
.inrcy-site-v2 .inrcy-area-map-list details[open]>summary>span:last-child{transform:rotate(90deg)}
.inrcy-site-v2 .inrcy-area-map-list iframe{display:block;width:100%;height:420px;max-width:100%;border:0;background:var(--site-surface)}
.inrcy-site-v2 .inrcy-area-map-list a{display:inline-block;margin:18px 22px;text-decoration:underline;text-underline-offset:4px;font-size:13px;font-weight:550}
.inrcy-site-v2[data-hero-layout="editorial"] .inrcy-site-intro[data-opening="lead"]{grid-template-columns:1.5fr .78fr;gap:7%;align-items:center;padding-top:100px;padding-bottom:110px}
.inrcy-site-v2[data-hero-layout="editorial"] .inrcy-site-intro[data-opening="lead"] h1{--site-title-max:90px;max-width:20ch}
.inrcy-site-v2[data-hero-layout="editorial"] .inrcy-site-intro[data-opening="lead"] .inrcy-site-art{aspect-ratio:3/4;max-height:540px;align-self:start;margin-top:28px}
.inrcy-site-v2[data-hero-layout="fullbleed"] .inrcy-site-intro[data-opening="lead"][data-has-image="true"]{position:relative;display:flex;align-items:flex-end;min-height:700px;padding:38px;margin-block:36px var(--site-gap);border-radius:var(--site-radius);overflow:hidden}
.inrcy-site-v2[data-hero-layout="fullbleed"] .inrcy-site-intro[data-opening="lead"] .inrcy-site-art{position:absolute;inset:0;width:100%;height:100%;max-height:none;aspect-ratio:auto;margin:0;border-radius:0}
.inrcy-site-v2[data-hero-layout="fullbleed"] .inrcy-site-intro[data-opening="lead"] .inrcy-site-intro-copy{width:min(650px,64%);padding:38px;background:var(--site-bg);color:var(--site-text);border-radius:calc(var(--site-radius)*.6)}
.inrcy-site-v2[data-hero-layout="fullbleed"] .inrcy-site-intro[data-opening="lead"] h1{--site-title-max:68px;max-width:20ch}
.inrcy-site-v2[data-hero-layout="fullbleed"] .inrcy-site-intro[data-has-image="false"] .inrcy-site-intro-copy{width:100%;padding:0;background:transparent}
.inrcy-site-v2[data-hero-layout="panorama"] .inrcy-site-intro[data-opening="lead"]{grid-template-columns:1fr;gap:46px;padding-top:72px}
.inrcy-site-v2[data-hero-layout="panorama"] .inrcy-site-intro[data-opening="lead"] .inrcy-site-intro-copy{display:grid;grid-template-columns:1.2fr .8fr;gap:0 12%;align-items:start}
.inrcy-site-v2[data-hero-layout="panorama"] .inrcy-site-intro[data-opening="lead"] .inrcy-site-kicker{grid-column:1/-1;margin-bottom:20px}
.inrcy-site-v2[data-hero-layout="panorama"] .inrcy-site-intro[data-opening="lead"] h1{--site-title-scale:5.9cqi;grid-column:1;grid-row:2/6;margin:0}
.inrcy-site-v2[data-hero-layout="panorama"] .inrcy-site-intro[data-opening="lead"] .inrcy-site-lead{grid-column:2;margin:8px 0 0}
.inrcy-site-v2[data-hero-layout="panorama"] .inrcy-site-intro[data-opening="lead"] :where(.inrcy-site-cta,.inrcy-site-intro-points){grid-column:2;justify-self:start}
.inrcy-site-v2[data-hero-layout="panorama"] .inrcy-site-intro[data-opening="lead"] .inrcy-site-art{width:100%;aspect-ratio:2.25;max-height:580px;margin:0}
.inrcy-site-v2[data-hero-layout="stacked"] .inrcy-site-intro[data-opening="lead"]{grid-template-columns:1fr;gap:48px;padding-top:70px}
.inrcy-site-v2[data-hero-layout="stacked"] .inrcy-site-intro[data-opening="lead"] .inrcy-site-intro-copy{width:min(100%,1000px);text-align:center;margin-inline:auto}
.inrcy-site-v2[data-hero-layout="stacked"] .inrcy-site-intro[data-opening="lead"] h1{--site-title-max:96px;max-width:20ch;margin-inline:auto}
.inrcy-site-v2[data-hero-layout="stacked"] .inrcy-site-intro[data-opening="lead"] :where(.inrcy-site-lead,.inrcy-site-intro-points){margin-inline:auto;justify-content:center}
.inrcy-site-v2[data-hero-layout="stacked"] .inrcy-site-intro[data-opening="lead"] .inrcy-site-art{width:100%;aspect-ratio:2;max-height:580px;margin:0}
.inrcy-site-v2 .inrcy-site-sections{display:grid;gap:var(--site-gap);padding-block:34px var(--site-gap)}
.inrcy-site-v2 .inrcy-project-section{min-width:0;position:relative;isolation:isolate}
.inrcy-site-v2 .inrcy-project-section[data-color-block="tint"]{color:var(--site-tint-text)}
.inrcy-site-v2 .inrcy-project-section[data-color-block="tint"]:before{content:"";position:absolute;z-index:-1;inset:-30px -12px;background:var(--site-tint);border-radius:calc(var(--site-radius)*1.5);pointer-events:none}
.inrcy-site-v2 .inrcy-project-section[data-color-block="tint"] .inrcy-site-cta{box-shadow:0 5px 15px #0000000a}
.inrcy-site-v2 .inrcy-project-section[data-color-block="accent"]{color:var(--site-button-text);padding:clamp(28px,4vw,54px);border:0}
.inrcy-site-v2 .inrcy-project-section[data-color-block="accent"]:before{content:"";position:absolute;z-index:-1;inset:0;background:var(--site-accent);border-radius:calc(var(--site-radius)*1.5);pointer-events:none}
.inrcy-site-v2 .inrcy-project-section[data-color-block="accent"] .inrcy-site-cta{background:var(--site-bg);color:var(--site-text);border-color:transparent}
.inrcy-site-v2 .inrcy-project-section[data-color-block="accent"] .inrcy-section-items li{border-color:currentColor}
.inrcy-site-v2 .inrcy-project-section[data-color-block="accent"][data-layout="bento"] .inrcy-section-items li:first-child{background:var(--site-bg);color:var(--site-text)}
.inrcy-site-v2 .inrcy-section-heading{max-width:900px}
.inrcy-site-v2 .inrcy-project-section :where(.inrcy-section-heading,.inrcy-section-copy)>p{max-width:65ch;margin-top:24px;white-space:pre-line}
.inrcy-site-v2 .inrcy-section-items{list-style:none;padding:0;display:grid;gap:24px;margin-top:36px}
.inrcy-site-v2 .inrcy-section-items li{min-width:0}
.inrcy-site-v2 .inrcy-section-items p{white-space:pre-line}
.inrcy-site-v2 .inrcy-section-number{display:block;font-size:12px;line-height:1.5;font-weight:600;letter-spacing:.12em;margin-bottom:42px}
.inrcy-site-v2 .inrcy-section-media{display:grid;grid-template-columns:1fr;gap:22px;min-width:0;margin-top:36px}
.inrcy-site-v2 .inrcy-section-image{aspect-ratio:3/2;min-height:0}
.inrcy-site-v2 .inrcy-section-media[data-image-count="2"]{grid-template-columns:1.25fr 1fr;align-items:start}
.inrcy-site-v2 .inrcy-section-media[data-image-count="2"] .inrcy-section-image:last-child{margin-top:64px;aspect-ratio:4/5}
.inrcy-site-v2 .inrcy-section-media[data-image-count="3"]{grid-template-columns:1.2fr .8fr .8fr;align-items:end}
.inrcy-site-v2 .inrcy-section-media[data-image-count="3"] .inrcy-section-image:first-child{aspect-ratio:4/5}
.inrcy-site-v2 .inrcy-section-media[data-image-count="3"] .inrcy-section-image:last-child{margin-bottom:46px}
.inrcy-site-v2[data-art-version="2"] .inrcy-section-media.inrcy-section-media--carousel[data-image-count]{display:block;min-width:0;max-width:100%}
.inrcy-site-v2 .inrcy-section-track{display:flex;align-items:flex-start;gap:18px;min-width:0;max-width:100%;overflow-x:auto;overflow-y:hidden;scroll-snap-type:x mandatory;overscroll-behavior-x:contain;scroll-behavior:smooth;scroll-padding-inline:1px;scrollbar-width:thin;scrollbar-color:var(--site-text) transparent;padding:2px 2px 12px}
.inrcy-site-v2 .inrcy-section-track>.inrcy-section-image:target{outline:2px solid currentColor;outline-offset:-2px}
.inrcy-site-v2 .inrcy-photo-controls{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin-top:12px}
.inrcy-site-v2 .inrcy-photo-controls a{display:flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;border:1px solid currentColor;border-radius:50%;font-size:11px;font-weight:600;letter-spacing:.04em;transition:background .18s ease,transform .18s ease}
.inrcy-site-v2 .inrcy-photo-controls a:hover{background:var(--site-bg);color:var(--site-text);transform:translateY(-2px)}
.inrcy-site-v2 [data-layout="split"]{display:grid;grid-template-columns:.9fr 1.1fr;gap:28px 10%;border-top:1px solid var(--site-rule);padding-top:46px}
.inrcy-site-v2 [data-layout="split"]>.inrcy-section-copy>p{margin-top:0}
.inrcy-site-v2 [data-layout="split"]>.inrcy-section-items{grid-column:1/-1;grid-template-columns:repeat(3,minmax(0,1fr));gap:36px}
.inrcy-site-v2 [data-layout="split"]>.inrcy-section-items li{border-top:1px solid var(--site-rule);padding-top:22px}
.inrcy-site-v2 [data-layout="split"]>.inrcy-section-media{grid-column:1/-1;margin-top:0}
.inrcy-site-v2 [data-layout="statement"]{padding-block:42px;border-block:1px solid var(--site-rule)}
.inrcy-site-v2 [data-layout="statement"] h2{font-size:clamp(44px,5.7vw,86px);max-width:22ch}
.inrcy-site-v2 [data-layout="statement"] .inrcy-section-heading{max-width:none}
.inrcy-site-v2 [data-layout="statement"] .inrcy-section-heading>p{margin-left:auto;max-width:58ch}
.inrcy-site-v2 [data-layout="statement"]>.inrcy-section-items{grid-template-columns:repeat(3,minmax(0,1fr))}
.inrcy-site-v2 [data-layout="statement"]>.inrcy-section-items li{padding-top:20px;border-top:1px solid var(--site-rule)}
.inrcy-site-v2 [data-layout="cards"] .inrcy-section-items{grid-template-columns:repeat(3,minmax(0,1fr))}
.inrcy-site-v2 [data-layout="cards"] .inrcy-section-items li{padding:30px;border:1px solid var(--site-rule);border-top:5px solid var(--site-accent);background:var(--site-surface);color:var(--site-card-text);border-radius:var(--site-radius);min-height:180px}
.inrcy-site-v2 [data-layout="cards"] .inrcy-section-items li:first-child{background:var(--site-accent);color:var(--site-button-text);border-color:transparent}
.inrcy-site-v2 [data-layout="cards"] .inrcy-section-items li:nth-child(2){background:var(--site-tint);color:var(--site-tint-text)}
.inrcy-site-v2 [data-layout="cards"] .inrcy-section-items h3{max-width:22ch}
.inrcy-site-v2 [data-layout="bento"]{display:grid;grid-template-columns:.9fr 1.1fr;gap:40px 8%;align-items:start}
.inrcy-site-v2 [data-layout="bento"] .inrcy-section-items{grid-template-columns:1fr;gap:0;margin:0}
.inrcy-site-v2 [data-layout="bento"] .inrcy-section-items li{display:grid;grid-template-columns:42px 1fr;gap:20px;align-items:start;min-height:0;padding:27px 0;border-bottom:1px solid var(--site-rule)}
.inrcy-site-v2 [data-layout="bento"] .inrcy-section-number{margin:5px 0 0}
.inrcy-site-v2 [data-layout="bento"][data-has-media="true"]{grid-template-columns:1.04fr .96fr;gap:38px 5%}
.inrcy-site-v2 [data-layout="bento"][data-has-media="true"]>.inrcy-section-heading{grid-column:1/-1}
.inrcy-site-v2 [data-layout="bento"][data-has-media="true"] .inrcy-section-media{grid-column:1;grid-row:2;margin:0}
.inrcy-site-v2 [data-layout="bento"][data-has-media="true"] .inrcy-section-items{grid-column:2;grid-row:2;gap:16px;align-self:stretch}
.inrcy-site-v2 [data-layout="bento"][data-has-media="true"] .inrcy-section-items li{display:flex;flex-direction:column;justify-content:space-between;min-height:145px;padding:26px 30px;border:1px solid var(--site-rule);border-radius:var(--site-radius);background:var(--site-surface);color:var(--site-card-text)}
.inrcy-site-v2 [data-layout="bento"][data-has-media="true"] .inrcy-section-items li:first-child{background:var(--site-accent);color:var(--site-button-text);border-color:transparent}
.inrcy-site-v2 [data-layout="bento"] .inrcy-section-media[data-image-count]{display:grid;grid-template-columns:1fr 1fr;gap:14px;align-items:start}
.inrcy-site-v2 [data-layout="bento"] .inrcy-section-media[data-image-count="1"]{grid-template-columns:1fr}
.inrcy-site-v2 [data-layout="bento"] .inrcy-section-media[data-image-count] .inrcy-section-image{aspect-ratio:1/1;margin:0}
.inrcy-site-v2 [data-layout="bento"] .inrcy-section-media[data-image-count="1"] .inrcy-section-image{aspect-ratio:4/5;max-height:650px}
.inrcy-site-v2 [data-layout="bento"] .inrcy-section-media[data-image-count="3"] .inrcy-section-image:first-child{grid-column:1/-1;aspect-ratio:16/10}
.inrcy-site-v2 [data-layout="steps"]{display:grid;grid-template-columns:.9fr 1.1fr;gap:28px 10%}
.inrcy-site-v2 [data-layout="steps"] .inrcy-section-heading{max-width:500px}
.inrcy-site-v2 [data-layout="steps"] .inrcy-section-items{margin:0;gap:0;border-top:1px solid var(--site-rule)}
.inrcy-site-v2 [data-layout="steps"] .inrcy-section-items li{display:grid;grid-template-columns:48px 1fr;gap:18px;padding:28px 0;border-bottom:1px solid var(--site-rule)}
.inrcy-site-v2 [data-layout="steps"] .inrcy-section-number{margin:4px 0 0}
.inrcy-site-v2 [data-layout="steps"]>.inrcy-section-media{grid-column:1/-1}
.inrcy-site-v2 [data-layout="diptych"]>.inrcy-section-heading{max-width:76ch}
.inrcy-site-v2 [data-layout="diptych"]>.inrcy-section-media{grid-template-columns:repeat(2,minmax(0,1fr));align-items:start;gap:clamp(12px,2.4vw,36px)}
.inrcy-site-v2 [data-layout="diptych"]>.inrcy-section-media[data-image-count="1"]{grid-template-columns:1fr}
.inrcy-site-v2 [data-layout="diptych"]>.inrcy-section-media .inrcy-section-image:nth-child(n){aspect-ratio:4/5;margin:0}
.inrcy-site-v2 [data-layout="diptych"]>.inrcy-section-media .inrcy-section-image:nth-child(2){aspect-ratio:5/4;align-self:end}
.inrcy-site-v2 [data-layout="diptych"]>.inrcy-section-media[data-image-count="1"] .inrcy-section-image{aspect-ratio:2/1}
.inrcy-site-v2 [data-layout="diptych"] .inrcy-section-items{display:flex;flex-wrap:wrap;gap:16px 36px}
.inrcy-site-v2 [data-layout="diptych"] .inrcy-section-items li{flex:1 1 190px;border-top:1px solid currentColor;padding-top:12px}
.inrcy-site-v2 [data-layout="index"]{display:grid;grid-template-columns:minmax(0,.8fr) minmax(0,1.2fr);gap:clamp(24px,5vw,72px);align-items:start}
.inrcy-site-v2 [data-layout="index"] .inrcy-section-items{gap:0;margin:0;counter-reset:catalog}
.inrcy-site-v2 [data-layout="index"] .inrcy-section-items li{counter-increment:catalog;display:grid;grid-template-columns:3ch minmax(0,1fr);gap:1em;padding-block:1.15em;border-top:1px solid currentColor;font-size:clamp(18px,1.6vw,24px);line-height:1.35}
.inrcy-site-v2 [data-layout="index"] .inrcy-section-items li:before{content:counter(catalog,decimal-leading-zero) / "";font-family:var(--site-font-body);font-size:.6em;letter-spacing:.08em;padding-top:.4em;font-variant-numeric:tabular-nums}
.inrcy-site-v2 [data-layout="index"]>.inrcy-section-media{grid-column:1/-1;margin:0}
@media(min-width:781px){.inrcy-site-v2 [data-layout="diptych"]>.inrcy-section-heading{display:grid;grid-template-columns:1fr 1fr;gap:0 clamp(28px,6vw,90px);max-width:none;align-items:end}.inrcy-site-v2 [data-layout="diptych"]>.inrcy-section-heading>p{margin-top:0}.inrcy-site-v2 [data-layout="diptych"]>.inrcy-section-heading>a{grid-column:2;justify-self:start}}
@media(max-width:780px){.inrcy-site-v2 [data-layout="index"]{display:block}.inrcy-site-v2 [data-layout="index"] :is(.inrcy-section-items,.inrcy-section-media){margin-top:28px}.inrcy-site-v2 [data-layout="diptych"]>.inrcy-section-media[data-image-count]{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.inrcy-site-v2 [data-layout="diptych"]>.inrcy-section-media[data-image-count="1"]{grid-template-columns:1fr}}
.inrcy-site-v2 [data-layout="showcase"][data-has-media="true"]{display:grid;grid-template-columns:1.04fr .96fr;align-items:center;gap:7%}
.inrcy-site-v2 [data-layout="showcase"] .inrcy-section-media{margin:0}
.inrcy-site-v2 [data-layout="showcase"] .inrcy-section-image{aspect-ratio:4/5;max-height:680px}
.inrcy-site-v2 [data-layout="showcase"] .inrcy-section-items{gap:0;margin-top:28px}
.inrcy-site-v2 [data-layout="showcase"] .inrcy-section-items li{padding-block:15px;border-bottom:1px solid var(--site-rule)}
.inrcy-site-v2 [data-layout="showcase"] .inrcy-section-media:not([data-image-count="1"]){display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:start}
.inrcy-site-v2 [data-layout="showcase"] .inrcy-section-media:not([data-image-count="1"]) .inrcy-section-image{aspect-ratio:4/5;margin:0;max-height:340px}
.inrcy-site-v2 [data-layout="showcase"] .inrcy-section-media[data-image-count="3"] .inrcy-section-image:first-child{grid-column:1/-1;aspect-ratio:16/10;max-height:380px}
.inrcy-site-v2[data-art-version="2"] .inrcy-section-media--carousel[data-image-count] .inrcy-section-track>.inrcy-section-image{flex:0 0 auto;width:100%;aspect-ratio:3/2;max-height:520px;margin:0;scroll-snap-align:start;scroll-margin-block:28px;scroll-margin-inline:2px}
.inrcy-site-v2 [data-layout="inset"]{padding:clamp(36px,6vw,82px);border-radius:var(--site-radius);background:var(--site-accent);color:var(--site-button-text)}
.inrcy-site-v2 [data-layout="inset"] .inrcy-section-heading{max-width:900px}
.inrcy-site-v2 [data-layout="inset"] h2{font-size:clamp(40px,5vw,76px);max-width:20ch}
.inrcy-site-v2 [data-layout="inset"] .inrcy-site-cta{background:transparent;color:inherit;border:1px solid currentColor}
.inrcy-site-v2 [data-layout="inset"] .inrcy-section-items{grid-template-columns:repeat(3,minmax(0,1fr))}
.inrcy-site-v2 [data-layout="inset"] .inrcy-section-items li{border-top:1px solid currentColor;padding-top:20px}
.inrcy-site-v2 [data-layout="accordion"]{border-top:1px solid var(--site-rule)}
.inrcy-site-v2 [data-layout="accordion"]+.inrcy-project-section[data-layout="accordion"]{margin-top:calc(-1 * var(--site-gap))}
.inrcy-site-v2 .inrcy-site-answer>summary{display:flex;align-items:center;justify-content:space-between;gap:30px;list-style:none;cursor:pointer;padding-block:32px}
.inrcy-site-v2 .inrcy-site-answer>summary::-webkit-details-marker{display:none}
.inrcy-site-v2 .inrcy-site-answer h2{font-family:var(--site-font-body);font-size:clamp(22px,2.5vw,34px);line-height:1.25;font-weight:500;letter-spacing:-.02em;max-width:44ch}
.inrcy-site-v2 .inrcy-site-plus{position:relative;display:block;flex:0 0 18px;width:18px;height:18px}
.inrcy-site-v2 .inrcy-site-plus:before,.inrcy-site-v2 .inrcy-site-plus:after{content:"";position:absolute;top:8px;left:1px;width:16px;height:1px;background:currentColor}
.inrcy-site-v2 .inrcy-site-plus:after{transform:rotate(90deg)}
.inrcy-site-v2 details[open]>summary>.inrcy-site-plus:after{transform:none}
.inrcy-site-v2 .inrcy-site-answer-body{max-width:800px;margin-left:auto;padding:0 48px 34px 0}
.inrcy-site-v2 .inrcy-site-answer-body>p{white-space:pre-line}
.inrcy-site-v2 [data-layout="contact"]{display:grid;grid-template-columns:1fr 1fr;gap:30px 10%;padding-block:48px;border-top:1px solid var(--site-rule)}
.inrcy-site-v2 .inrcy-site-contact-links{display:grid;gap:0;align-content:start;min-width:0}
.inrcy-site-v2 .inrcy-site-contact-links a{display:grid;grid-template-columns:1fr 24px;gap:8px 14px;padding-block:25px;border-bottom:1px solid var(--site-rule)}
.inrcy-site-v2 .inrcy-site-contact-links a>span{font-size:11px;letter-spacing:.08em;text-transform:uppercase;grid-column:1}
.inrcy-site-v2 .inrcy-site-contact-links strong{font-size:clamp(19px,2.1vw,28px);font-weight:500;line-height:1.35;grid-column:1}
.inrcy-site-v2 .inrcy-site-contact-links svg{width:22px;height:22px;grid-column:2;grid-row:1/3;align-self:center}
.inrcy-site-v2 [data-layout="contact"]>.inrcy-section-media,.inrcy-site-v2 [data-layout="contact"]>.inrcy-section-items{grid-column:1/-1}
.inrcy-site-v2 .inrcy-site-video{width:min(100%,1000px);margin-inline:auto}
.inrcy-site-v2 .inrcy-site-video video{display:block;width:100%;max-height:540px;aspect-ratio:16/9;object-fit:contain;background:var(--site-surface);border-radius:var(--site-radius)}
.inrcy-site-v2 .inrcy-site-video figcaption{font-size:12px;margin-top:12px;max-width:65ch}
.inrcy-site-v2 .inrcy-site-news{min-width:0;border-top:4px solid var(--site-accent);padding-top:46px}
.inrcy-site-v2 .inrcy-site-news iframe{display:block;width:100%;height:560px;border:0;margin-top:24px;background:transparent}
.inrcy-site-v2[data-art-version="2"] .inrcy-project-section[data-photo-flow="carousel"]{display:block}
.inrcy-site-v2[data-art-version="2"] .inrcy-project-section[data-photo-flow="carousel"]>.inrcy-section-copy{max-width:900px;margin:0}
.inrcy-site-v2[data-art-version="2"] .inrcy-project-section[data-photo-flow="carousel"]>.inrcy-section-media{margin-top:36px;width:100%}
.inrcy-site-v2[data-art-version="2"] .inrcy-project-section[data-photo-flow="carousel"]>.inrcy-section-items{margin-top:30px}
.inrcy-site-v2 .inrcy-site-footer{position:relative;isolation:isolate;display:grid;grid-template-columns:1.35fr .7fr 1fr;gap:48px 7%;border-top:5px solid var(--site-accent);padding-top:66px;color:var(--site-tint-text)}
.inrcy-site-v2 .inrcy-site-footer:before{content:"";position:absolute;z-index:-1;inset:0 calc(-1 * var(--site-edge));background:var(--site-tint);pointer-events:none}
.inrcy-site-v2 .inrcy-site-footer-brand>a{display:block;font-family:var(--site-font-display);font-size:clamp(30px,3.8vw,54px);line-height:1.1;letter-spacing:-.025em}
.inrcy-site-v2 .inrcy-site-footer-brand>p{max-width:38ch;margin-top:24px;font-size:14px;line-height:1.8}
.inrcy-site-v2 .inrcy-site-footer-nav ul{padding:0;list-style:none;display:grid;gap:10px;margin-top:24px;font-size:14px}
.inrcy-site-v2 .inrcy-site-footer-nav a{display:inline-block;padding-block:2px}
.inrcy-site-v2 .inrcy-site-footer .inrcy-site-contact-links a{padding-block:0 19px;margin-bottom:18px}
.inrcy-site-v2 .inrcy-site-footer .inrcy-site-contact-links strong{font-size:16px}
.inrcy-site-v2 .inrcy-site-colophon{grid-column:1/-1;display:flex;justify-content:space-between;gap:24px;border-top:1px solid var(--site-rule);font-size:11px;letter-spacing:.04em;padding-block:24px;margin-top:15px}
.inrcy-site-v2[data-typography="modern-sans"]{--site-font-display:var(--site-font-body)}
.inrcy-site-v2[data-typography="architectural"]{--site-font-display:var(--site-font-body)}
.inrcy-site-v2[data-typography="architectural"] h1{font-weight:600;letter-spacing:-.055em;line-height:1.01}
.inrcy-site-v2[data-typography="architectural"] h2{font-weight:550}
.inrcy-site-v2[data-typography="modern-sans"] :where(h1,h2),.inrcy-site-v2[data-typography="architectural"] :where(h1,h2){font-weight:600}
.inrcy-site-v2[data-signature="expressive"] [data-layout="statement"] h2,.inrcy-site-v2[data-signature="contrast"] [data-layout="inset"] h2{text-decoration-line:underline;text-decoration-thickness:.035em;text-underline-offset:.14em;text-decoration-skip-ink:auto}
.inrcy-site-v2:not(:lang(th)):not(:lang(zh))[data-art-concept="graphic"] [data-layout="statement"] h2{font-family:"iNrCy Site Editorial",Georgia,"Times New Roman",serif;font-style:italic;font-weight:500}
.inrcy-site-v2[data-art-concept="graphic"] .inrcy-site-intro h1:after{content:"";display:block;width:1.55em;height:.065em;min-height:3px;margin-top:.32em;background:var(--site-accent)}
.inrcy-site-v2[data-spacing="airy"]{--site-gap:clamp(92px,10vw,160px)}
.inrcy-site-v2[data-spacing="compact"]{--site-gap:clamp(56px,6.5vw,94px)}
.inrcy-site-v2[data-header="framed"] .inrcy-site-header{border:1px solid transparent;border-radius:22px;min-height:98px;padding-inline:30px;margin-top:24px;background:var(--site-accent);color:var(--site-button-text);box-shadow:0 8px 28px #00000007}
.inrcy-site-v2[data-header="framed"] .inrcy-site-brand-symbol{color:inherit}
.inrcy-site-v2[data-header="framed"] .inrcy-site-nav--desktop a[aria-current]{text-decoration-color:currentColor}
.inrcy-site-v2[data-header="framed"] .inrcy-site-nav--desktop li:last-child a{background:var(--site-bg);color:var(--site-text)}
.inrcy-site-v2 .inrcy-site-header[style] .inrcy-site-nav--desktop a[aria-current]{text-decoration-color:currentColor}
.inrcy-site-v2[data-header="split"] .inrcy-site-header{align-items:center;padding-block:26px;border-bottom:2px solid var(--site-text)}
.inrcy-site-v2[data-header="split"] .inrcy-site-header:after{content:"";position:absolute;bottom:-2px;left:0;width:20%;height:5px;background:var(--site-accent)}
.inrcy-site-v2[data-header="split"] .inrcy-site-brand{font-family:var(--site-font-display);font-size:clamp(28px,3vw,44px);font-weight:500}
.inrcy-site-v2[data-signature="quiet"] .inrcy-site-cta{background:transparent;color:inherit;padding-inline:0;border-bottom:1px solid currentColor;border-radius:0;gap:44px}
.inrcy-site-v2[data-signature="contrast"] .inrcy-project-section[data-layout="statement"]{background:var(--site-accent);color:var(--site-button-text);padding:clamp(34px,6vw,76px);border:0;border-radius:var(--site-radius)}
.inrcy-site-v2[data-signature="expressive"]{--site-radius:3px;--site-title-max:84px}
.inrcy-site-v2[data-signature="expressive"] [data-layout="bento"] .inrcy-section-items li{border-top:4px solid currentColor}
.inrcy-site-v2[data-signature="expressive"] [data-layout="statement"]{padding:clamp(34px,6vw,76px);border-left:6px solid var(--site-accent);border-block:0;background:var(--site-tint);color:var(--site-tint-text)}
.inrcy-site-v2[data-signature="expressive"] .inrcy-site-footer-brand>a{font-size:clamp(36px,5vw,72px)}
.inrcy-site-v2[data-detail="minimal"] .inrcy-site-kicker:before{display:none}
.inrcy-site-v2[data-detail="outline"] .inrcy-site-header{border:1px solid var(--site-rule);padding-inline:24px}
.inrcy-site-v2[data-grid="asymmetric"] .inrcy-project-section[data-layout="cards"] .inrcy-section-items{grid-template-columns:1.15fr 1fr .85fr}
.inrcy-site-v2[data-grid="stacked"] [data-layout="cards"] .inrcy-section-items{grid-template-columns:1fr}
.inrcy-site-v2[data-grid="stacked"] [data-layout="cards"] .inrcy-section-items li{min-height:0;display:flex;align-items:center}
.inrcy-site-v2[data-rhythm="alternating"] [data-layout="showcase"]:nth-child(even)>.inrcy-section-media{order:1}
.inrcy-site-v2[data-rhythm="alternating"] [data-layout="showcase"]:nth-child(even)>.inrcy-section-copy{order:0}
.inrcy-site-v2[data-rhythm="progressive"] [data-layout="statement"]:nth-child(3n){margin-left:10%;width:90%}
.inrcy-site-v2 [data-density="brief"] .inrcy-section-heading>p{max-width:52ch}
.inrcy-site-v2 [data-density="detailed"]{font-size:17px;line-height:1.8}
.inrcy-site-v2:lang(zh),.inrcy-site-v2:lang(th){letter-spacing:normal;word-break:normal}
.inrcy-site-v2:lang(zh){--site-font-body:"PingFang SC","Microsoft YaHei",Arial,sans-serif;--site-font-display:"Songti SC","SimSun","PingFang SC",serif}
.inrcy-site-v2:lang(th){--site-font-body:"Thonburi","Leelawadee UI",Tahoma,sans-serif;--site-font-display:"Thonburi","Leelawadee UI",Tahoma,sans-serif}
.inrcy-site-v2:lang(zh) :where(h1,h2,h3,.inrcy-site-kicker),.inrcy-site-v2:lang(th) :where(h1,h2,h3,.inrcy-site-kicker){letter-spacing:normal;line-height:1.3;text-transform:none}
@media(min-width:1101px){
 .inrcy-site-v2[data-art-concept="graphic"] [data-layout="steps"]{grid-template-columns:1fr;gap:38px}
 .inrcy-site-v2[data-art-concept="graphic"] [data-layout="steps"] .inrcy-section-heading{max-width:850px}
 .inrcy-site-v2[data-art-concept="graphic"] [data-layout="steps"][data-items="3"] .inrcy-section-items{grid-template-columns:repeat(3,minmax(0,1fr));border-top:2px solid currentColor;gap:32px}
 .inrcy-site-v2[data-art-concept="graphic"] [data-layout="steps"][data-items="3"] .inrcy-section-items li{display:block;border-bottom:0;padding:24px 12px 0 0}
 .inrcy-site-v2[data-art-concept="graphic"] [data-layout="steps"][data-items="3"] .inrcy-section-number{font-family:var(--site-font-display);font-size:clamp(38px,4vw,62px);font-weight:500;line-height:1.1;letter-spacing:-.03em;margin:0 0 24px}
}
@media(max-width:1050px){
 .inrcy-site-v2{--site-edge:32px}
 .inrcy-site-v2 .inrcy-site-header{gap:24px}.inrcy-site-v2 .inrcy-site-nav ul{gap:18px}
 .inrcy-site-v2 .inrcy-site-nav a{font-size:12px}
 .inrcy-site-v2 .inrcy-site-intro{min-height:560px;gap:5%}
 .inrcy-site-v2[data-hero-layout="fullbleed"] .inrcy-site-intro[data-opening="lead"][data-has-image="true"]{min-height:640px;padding:28px}
 .inrcy-site-v2[data-hero-layout="fullbleed"] .inrcy-site-intro[data-opening="lead"] .inrcy-site-intro-copy{width:72%;padding:28px}
 .inrcy-site-v2 [data-layout="showcase"][data-has-media="true"]{gap:5%}
 .inrcy-site-v2 .inrcy-site-footer{gap:35px}
}
@media(min-width:781px) and (max-width:1100px){
 .inrcy-site-v2 .inrcy-site-nav--desktop{display:none}
 .inrcy-site-v2 .inrcy-site-mobile-menu{display:block;position:static}
 .inrcy-site-v2 .inrcy-site-mobile-menu>summary{display:flex;align-items:center;gap:14px;list-style:none;cursor:pointer;font-size:13px;font-weight:600;padding:14px 0}
 .inrcy-site-v2 .inrcy-site-mobile-menu>summary::-webkit-details-marker{display:none}
 .inrcy-site-v2 .inrcy-site-nav--mobile{position:absolute;top:calc(100% + 10px);right:0;width:330px;padding:20px 24px;border:1px solid var(--site-rule);border-radius:12px;background:var(--site-bg);color:var(--site-text);box-shadow:0 18px 45px #00000014}
 .inrcy-site-v2 .inrcy-site-nav--mobile ul{display:flex;align-items:stretch;flex-direction:column;gap:0}
 .inrcy-site-v2 .inrcy-site-nav--mobile a{font-size:15px;padding-block:15px;border-bottom:1px solid var(--site-rule)}
 .inrcy-site-v2 .inrcy-site-nav--mobile li:last-child a{padding:15px 0;border:0;border-radius:0}
}
@media(max-width:780px){
 .inrcy-site-v2{--site-edge:22px;--site-gap:64px}
 .inrcy-site-v2 .inrcy-site-header{min-height:76px;gap:24px}
 .inrcy-site-v2 .inrcy-site-brand{max-width:68%;font-size:22px;letter-spacing:-.025em}
 .inrcy-site-v2 .inrcy-site-logo{max-width:min(180px,100%);max-height:46px}
 .inrcy-site-v2 .inrcy-site-brand-symbol{width:26px;height:26px;flex-basis:26px}
 .inrcy-site-v2 .inrcy-site-nav--desktop{display:none}
 .inrcy-site-v2 .inrcy-site-mobile-menu{display:block;position:static}
 .inrcy-site-v2 .inrcy-site-mobile-menu>summary{display:flex;align-items:center;gap:14px;list-style:none;cursor:pointer;font-size:12px;font-weight:600;padding:14px 0}
 .inrcy-site-v2 .inrcy-site-mobile-menu>summary::-webkit-details-marker{display:none}
 .inrcy-site-v2 .inrcy-site-nav--mobile{position:absolute;top:calc(100% + 10px);right:0;width:min(330px,calc(100vw - var(--site-edge)*2));padding:20px 24px;border:1px solid var(--site-rule);border-radius:12px;background:var(--site-bg);color:var(--site-text);box-shadow:0 18px 45px #00000014}
 .inrcy-site-v2 .inrcy-site-nav--mobile ul{display:flex;align-items:stretch;flex-direction:column;gap:0}
 .inrcy-site-v2 .inrcy-site-nav--mobile a{font-size:15px;padding-block:15px;border-bottom:1px solid var(--site-rule)}
 .inrcy-site-v2 .inrcy-site-nav--mobile li:last-child a{padding:15px 0;border:0;border-radius:0}
 .inrcy-site-v2 .inrcy-site-intro,.inrcy-site-v2[data-hero-layout] .inrcy-site-intro[data-opening="lead"]{display:flex;flex-direction:column;align-items:stretch;min-height:0;gap:36px;padding:52px 0 60px;margin-block:0;overflow:visible}
 .inrcy-site-v2 .inrcy-site-intro[data-opening="lead"]:before{right:0;top:auto;bottom:40px;width:78%;height:44%;border-radius:50% 50% 3px 3px;transform:none}
 .inrcy-site-v2 .inrcy-site-intro[data-has-image="false"]:before{top:25%;bottom:auto;width:42%;height:40%;border-radius:50%;opacity:.5}
 .inrcy-site-v2 .inrcy-site-hero-signature{display:none}
 .inrcy-site-v2 .inrcy-site-intro h1,.inrcy-site-v2[data-hero-layout] .inrcy-site-intro[data-opening="lead"] h1,.inrcy-site-v2[data-signature="expressive"] .inrcy-site-intro[data-opening="lead"] h1{--site-title-scale:11.3cqi;--site-title-max:68px;line-height:1.05;letter-spacing:-.025em;max-width:22ch}
 .inrcy-site-v2 .inrcy-site-kicker{font-size:10px;letter-spacing:.1em}
 .inrcy-site-v2 .inrcy-site-lead{font-size:16px;margin-top:24px;max-width:58ch}
 .inrcy-site-v2 .inrcy-site-art,.inrcy-site-v2[data-hero-layout] .inrcy-site-intro[data-opening="lead"] .inrcy-site-art{position:relative;inset:auto;width:100%;height:auto;max-height:470px;aspect-ratio:5/4;margin:0}
 .inrcy-site-v2[data-hero-layout="editorial"] .inrcy-site-intro[data-opening="lead"] .inrcy-site-art{width:82%;aspect-ratio:1/1;align-self:flex-end}
 .inrcy-site-v2[data-hero-layout="fullbleed"] .inrcy-site-intro[data-opening="lead"][data-has-image="true"]{min-height:0;padding:0;gap:0;margin-block:28px 64px;overflow:visible;border-radius:0}
 .inrcy-site-v2[data-hero-layout="fullbleed"] .inrcy-site-intro[data-opening="lead"] .inrcy-site-art{order:-1;border-radius:var(--site-radius)}
 .inrcy-site-v2[data-hero-layout="fullbleed"] .inrcy-site-intro[data-opening="lead"] .inrcy-site-intro-copy{width:calc(100% - 24px);margin:-28px auto 0;padding:24px 18px 0;border-radius:10px 10px 0 0}
 .inrcy-site-v2[data-hero-layout="panorama"] .inrcy-site-intro[data-opening="lead"] .inrcy-site-intro-copy{display:block}
 .inrcy-site-v2[data-hero-layout="stacked"] .inrcy-site-intro[data-opening="lead"] .inrcy-site-intro-copy{text-align:left}
 .inrcy-site-v2[data-hero-layout="stacked"] .inrcy-site-intro-points{justify-content:flex-start}
 .inrcy-site-v2 .inrcy-site-intro[data-opening="compact"]{padding-block:42px;gap:0}
 .inrcy-site-v2 .inrcy-site-intro[data-opening="compact"][data-has-image="true"]{display:flex;gap:30px;padding-block:42px}
 .inrcy-site-v2 .inrcy-site-intro[data-opening="compact"][data-has-image="true"] .inrcy-site-art{width:100%;aspect-ratio:16/10;max-height:300px;margin:0}
 .inrcy-site-v2 .inrcy-site-intro[data-opening="compact"] h1{--site-title-max:52px}
 .inrcy-site-v2 .inrcy-site-sections{gap:var(--site-gap);padding-block:18px 64px}
 .inrcy-site-v2 .inrcy-site-chapters{display:block;margin-bottom:32px}
 .inrcy-site-v2 .inrcy-site-chapters a{padding:18px 6px;gap:18px;font-size:19px}
 .inrcy-site-v2 .inrcy-site-chapters a+a{padding-left:6px;border-left:0;border-top:1px solid var(--site-rule)}
 .inrcy-site-v2 .inrcy-site-area-map{padding:26px 16px}
 .inrcy-site-v2 .inrcy-area-map-list{grid-template-columns:1fr;gap:14px}
 .inrcy-site-v2 .inrcy-area-map-list iframe{height:320px}
 .inrcy-site-v2 .inrcy-project-section[data-color-block="tint"]:before{inset:-22px -10px}
 .inrcy-site-v2 .inrcy-project-section[data-color-block="accent"]{padding:28px 16px}
 .inrcy-site-v2 h2{font-size:clamp(32px,8.8vw,46px);line-height:1.09}
 .inrcy-site-v2 [data-layout="split"],.inrcy-site-v2 [data-layout="steps"],.inrcy-site-v2 [data-layout="contact"],.inrcy-site-v2 [data-layout="showcase"][data-has-media="true"],.inrcy-site-v2 [data-layout="bento"],.inrcy-site-v2 [data-layout="bento"][data-has-media]{display:block}
 .inrcy-site-v2 [data-layout="split"]{padding-top:30px}
 .inrcy-site-v2 [data-layout="split"]>.inrcy-section-copy>p{margin-top:24px}
 .inrcy-site-v2 [data-layout="showcase"]>.inrcy-section-copy{margin-top:32px}
 .inrcy-site-v2 [data-layout="showcase"] .inrcy-section-image{aspect-ratio:5/4;max-height:480px}
 .inrcy-site-v2 [data-layout="statement"]{padding-block:30px}
 .inrcy-site-v2[data-signature="expressive"] [data-layout="statement"]{padding:30px 22px}
 .inrcy-site-v2 [data-layout="statement"] h2{font-size:clamp(37px,10vw,56px)}
 .inrcy-site-v2 [data-layout="statement"] .inrcy-section-heading>p{margin-left:0}
 .inrcy-site-v2 .inrcy-section-items{gap:16px;margin-top:28px}
 .inrcy-site-v2 .inrcy-project-section[data-layout="bento"]>.inrcy-section-items,.inrcy-site-v2 .inrcy-project-section[data-layout="split"]>.inrcy-section-items,.inrcy-site-v2 .inrcy-project-section[data-layout="statement"]>.inrcy-section-items,.inrcy-site-v2 .inrcy-project-section[data-layout="inset"]>.inrcy-section-items,.inrcy-site-v2[data-grid] .inrcy-project-section[data-layout="cards"]>.inrcy-section-items{display:grid;grid-template-columns:1fr}
 .inrcy-site-v2 [data-layout="bento"] .inrcy-section-items li{grid-column:auto;grid-row:auto}
 .inrcy-site-v2 [data-layout="bento"][data-has-media="true"] .inrcy-section-items li{min-height:140px;padding:24px}
 .inrcy-site-v2 [data-layout="bento"][data-has-media]>.inrcy-section-media{margin-top:30px}
 .inrcy-site-v2 [data-layout="bento"][data-has-media]>.inrcy-section-items{margin-top:24px}
 .inrcy-site-v2 [data-layout="bento"][data-has-media="false"] .inrcy-section-items li{min-height:0;padding:24px 0}
 .inrcy-site-v2 [data-layout="cards"] .inrcy-section-items li{min-height:0;padding:25px}
 .inrcy-site-v2 .inrcy-section-number{margin-bottom:24px}
 .inrcy-site-v2 [data-layout="steps"] .inrcy-section-items{margin-top:30px}
 .inrcy-site-v2 [data-layout="steps"] .inrcy-section-items li{grid-template-columns:34px 1fr;gap:16px;padding-block:23px}
 .inrcy-site-v2 .inrcy-section-media[data-image-count]{grid-template-columns:1fr;gap:18px;margin-top:30px}
 .inrcy-site-v2 [data-layout="showcase"] .inrcy-section-media[data-image-count]{display:grid;grid-template-columns:1fr}
 .inrcy-site-v2 [data-layout="showcase"] .inrcy-section-media[data-image-count="3"] .inrcy-section-image:first-child{grid-column:auto}
 .inrcy-site-v2 .inrcy-section-media[data-image-count] .inrcy-section-image{aspect-ratio:5/4;margin:0}
 .inrcy-site-v2 .inrcy-section-media[data-image-count] .inrcy-section-image:first-child,.inrcy-site-v2 .inrcy-section-media[data-image-count] .inrcy-section-image:last-child,.inrcy-site-v2 [data-layout="showcase"] .inrcy-section-media[data-image-count] .inrcy-section-image{aspect-ratio:5/4;margin:0}
 .inrcy-site-v2 [data-layout="diptych"] .inrcy-section-media[data-image-count]:not([data-image-count="1"]) .inrcy-section-image:first-child{aspect-ratio:4/5}
 .inrcy-site-v2[data-art-version="2"] .inrcy-section-media--carousel[data-image-count] .inrcy-section-track>.inrcy-section-image{aspect-ratio:5/4;max-height:390px}
 .inrcy-site-v2 [data-layout="inset"],.inrcy-site-v2[data-signature="contrast"] [data-layout="statement"]{padding:32px 26px}
 .inrcy-site-v2 [data-layout="inset"] h2{font-size:clamp(35px,9vw,48px)}
 .inrcy-site-v2 .inrcy-site-answer>summary{gap:20px;padding-block:26px}
 .inrcy-site-v2 .inrcy-site-answer h2{font-size:22px;line-height:1.3}
 .inrcy-site-v2 .inrcy-site-answer-body{padding-right:0}
 .inrcy-site-v2 [data-layout="contact"]{padding-block:30px}
 .inrcy-site-v2 [data-layout="contact"] .inrcy-site-contact-links{margin-top:24px}
 .inrcy-site-v2 .inrcy-site-contact-links strong{font-size:23px}
 .inrcy-site-v2 .inrcy-site-video video{max-height:320px}
 .inrcy-site-v2 .inrcy-site-news iframe{height:520px}
 .inrcy-site-v2 .inrcy-site-brand[data-logo-shape="wordmark"] img{max-width:min(190px,100%);max-height:42px}
 .inrcy-site-v2 .inrcy-site-brand:is([data-logo-shape="portrait"],[data-logo-shape="symbol"]) img{max-height:52px}
 .inrcy-site-v2 .inrcy-site-footer{grid-template-columns:1fr 1fr;gap:36px 26px;padding-top:45px}
 .inrcy-site-v2 .inrcy-site-footer-brand{grid-column:1/-1}
 .inrcy-site-v2 .inrcy-site-footer-brand>a{font-size:42px}
 .inrcy-site-v2 .inrcy-site-footer-contact{grid-column:1/-1}
 .inrcy-site-v2 .inrcy-site-colophon{margin-top:0;padding-block:22px}
 .inrcy-site-v2[data-header="framed"] .inrcy-site-header{min-height:70px;padding-inline:20px;margin-top:14px;border-radius:18px}
 .inrcy-site-v2[data-header="split"] .inrcy-site-header{padding-block:20px;align-items:center}
 .inrcy-site-v2[data-header="split"] .inrcy-site-brand{font-size:28px}
 .inrcy-site-v2[data-detail="outline"] .inrcy-site-header{padding-inline:18px}
 .inrcy-site-v2[data-rhythm="progressive"] [data-layout="statement"]:nth-child(3n){margin-left:0;width:100%}
 .inrcy-site-v2:lang(zh) :where(h1,h2,h3,.inrcy-site-kicker),.inrcy-site-v2:lang(th) :where(h1,h2,h3,.inrcy-site-kicker){letter-spacing:normal;line-height:1.3}
 .inrcy-site-v2[data-hero-layout="fullbleed"] .inrcy-site-intro[data-has-image="false"] .inrcy-site-intro-copy{width:100%;margin:0;padding:0;background:transparent}
}
@media(max-width:440px){.inrcy-site-v2[data-hero-layout="fullbleed"] .inrcy-site-intro[data-opening="lead"][data-has-image="true"] .inrcy-site-intro-copy{width:100%;padding-inline:clamp(0px,calc(10vw - 32px),10px)}}
@media(max-width:360px){.inrcy-site-v2[data-art-version="2"][data-hero-layout] .inrcy-site-intro[data-opening] h1{letter-spacing:-.036em;font-weight:500}.inrcy-site-v2{--site-edge:16px}.inrcy-site-v2 .inrcy-site-brand{font-size:20px}.inrcy-site-v2 .inrcy-site-cta{gap:22px;padding:14px 18px}.inrcy-site-v2 .inrcy-site-footer-brand>a{font-size:36px}}
@media(prefers-reduced-motion:reduce){.inrcy-site-v2 *{animation:none!important;transition:none!important;scroll-behavior:auto!important}.inrcy-site-v2 :where(.inrcy-site-art,.inrcy-section-image):hover img{transform:none}}
.inrcy-site-v2:lang(zh)[data-art-version="2"][data-hero-layout] .inrcy-site-intro h1,.inrcy-site-v2:lang(th)[data-art-version="2"][data-hero-layout] .inrcy-site-intro h1,.inrcy-site-v2:lang(zh) .inrcy-project-section h2,.inrcy-site-v2:lang(th) .inrcy-project-section h2,.inrcy-site-v2:lang(zh) :where(h3,.inrcy-site-brand,.inrcy-site-kicker),.inrcy-site-v2:lang(th) :where(h3,.inrcy-site-brand,.inrcy-site-kicker){letter-spacing:normal;line-height:1.3}
.inrcy-site-v2 .inrcy-site-news[data-local-surface="true"]{padding:clamp(16px,3vw,40px);border-radius:var(--site-radius)}
.inrcy-site-v2 .inrcy-site-footer[data-local-surface="true"] :where(a,p,small,strong,span),.inrcy-site-v2 .inrcy-site-news[data-local-surface="true"] h2{color:var(--block-text)}
.inrcy-site-v2 [data-local-surface="true"]::before{background:var(--block-bg)}
.inrcy-site-v2 .inrcy-project-section[data-local-surface="true"]{isolation:isolate;padding:clamp(24px,4vw,64px);border-radius:var(--site-radius)}
.inrcy-site-v2 [data-local-surface="true"] :where(.inrcy-section-heading,.inrcy-section-copy,.inrcy-site-intro-copy,h1,h2,.inrcy-site-lead,.inrcy-site-kicker){color:var(--block-text)}
.inrcy-site-v2[data-hero-layout] .inrcy-site-intro[data-opening][data-local-surface="true"] .inrcy-site-intro-copy{background:var(--block-bg);color:var(--block-text)}
`;
export const SITE_STATIC_V2_CSS = SITE_TYPOGRAPHY_V2_CSS + SITE_STATIC_V2_LAYOUT_CSS;

/** Sent only with a versioned creation program. Historical publication hashes include the CSS bytes. */
export const SITE_PROGRAM_V1_CSS = String.raw`
.inrcy-site-v2[data-program] .inrcy-site-header{min-height:84px;gap:clamp(16px,2.4vw,36px)}
.inrcy-site-v2[data-program] .inrcy-site-brand[data-logo-shape]{flex-shrink:0;max-width:min(24%,220px)}
.inrcy-site-v2[data-program] .inrcy-site-brand:has(.inrcy-brand-name) img{max-width:52px;max-height:52px;flex-shrink:0}
.inrcy-site-v2[data-program] .inrcy-brand-name{min-width:0;font:600 clamp(19px,2vw,29px)/1.12 var(--site-font-body);letter-spacing:-.035em}
.inrcy-site-v2[data-program] .inrcy-site-header:has(.inrcy-brand-name):before{background:linear-gradient(90deg,var(--site-logo-surface,transparent) 0 46px,transparent 62px)}
.inrcy-site-v2[data-program][data-header="framed"] .inrcy-site-header:has(.inrcy-brand-name):before{background:linear-gradient(90deg,var(--site-logo-surface,transparent) 0 76px,transparent 92px)}
.inrcy-site-v2[data-program] .inrcy-site-header .inrcy-site-nav--desktop ul{gap:clamp(12px,1.35vw,22px)}
.inrcy-site-v2[data-program="essential"]{--site-gap:clamp(52px,6vw,92px)}
.inrcy-site-v2[data-program="local-guide"]{--site-gap:clamp(64px,7vw,100px)}
.inrcy-site-v2[data-program="offer-collection"]{--site-gap:clamp(52px,6vw,88px)}
.inrcy-site-v2[data-program="field-guide"]{--site-gap:clamp(68px,8vw,118px)}
.inrcy-site-v2[data-program="decision-guide"]{--site-gap:clamp(55px,6.6vw,98px)}
.inrcy-site-v2[data-program="magazine"]{--site-gap:clamp(76px,9vw,142px)}
.inrcy-site-v2 .inrcy-site-intro[data-page-opening]{min-height:0;max-width:none;gap:clamp(28px,5vw,72px);padding-block:clamp(40px,5.4vw,84px);align-items:center}
.inrcy-site-v2 .inrcy-site-intro[data-page-opening]:before{display:none}
.inrcy-site-v2 [data-page-opening] .inrcy-site-intro-copy{container-type:normal}
.inrcy-site-v2 [data-page-opening] h1{max-width:19ch;font-size:clamp(38px,5.6vw,85px);line-height:1.04;margin:0}
.inrcy-site-v2 [data-page-opening] .inrcy-site-kicker{margin:0 0 16px}
.inrcy-site-v2 [data-page-opening] .inrcy-site-kicker:before{display:none}
.inrcy-site-v2 [data-page-opening] .inrcy-site-lead{margin-top:20px;max-width:55ch}
.inrcy-site-v2 [data-page-opening] .inrcy-program-art{width:100%;min-width:0}
.inrcy-site-v2 [data-page-opening] .inrcy-program-art figure{width:100%;height:auto;margin:0;max-height:none;box-shadow:none;border-radius:var(--site-radius);aspect-ratio:var(--program-aspect,4/3)}
.inrcy-site-v2 [data-page-opening] .inrcy-program-art[data-paired="true"]{display:grid;grid-template-columns:1.35fr .85fr;gap:clamp(8px,1.2vw,20px);align-items:end}
.inrcy-site-v2 [data-page-opening] .inrcy-program-art[data-paired="true"] figure:last-child{aspect-ratio:3/4}
.inrcy-site-v2 .inrcy-site-intro[data-crop="portrait"]{--program-aspect:4/5}
.inrcy-site-v2 .inrcy-site-intro[data-crop="detail"]{--program-aspect:5/4}
.inrcy-site-v2 .inrcy-site-intro[data-crop="sequence"]{--program-aspect:16/9}
.inrcy-site-v2 .inrcy-site-intro[data-page-opening="essential"]{grid-template-columns:minmax(0,1.1fr) minmax(0,.9fr);--program-aspect:6/5}
.inrcy-site-v2 .inrcy-site-intro:is([data-page-opening="local-guide"],[data-page-opening="about"]){grid-template-columns:minmax(0,.88fr) minmax(0,1.12fr)}
.inrcy-site-v2 .inrcy-site-intro:is([data-page-opening="local-guide"],[data-page-opening="about"])>.inrcy-program-art{order:-1}
.inrcy-site-v2 .inrcy-site-intro[data-page-opening="local-guide"]{--program-aspect:1/1;padding-bottom:clamp(38px,4vw,60px);border-bottom:1px solid var(--site-rule)}
.inrcy-site-v2 .inrcy-site-intro[data-page-opening="about"]{--program-aspect:4/5;gap:clamp(30px,8vw,110px)}
.inrcy-site-v2 .inrcy-site-intro[data-page-opening="offer-collection"]{grid-template-columns:minmax(0,.78fr) minmax(0,1.22fr);--program-aspect:3/4}
.inrcy-site-v2 .inrcy-site-intro[data-page-opening="offer-collection"] .inrcy-program-art[data-paired="true"]{grid-template-columns:1fr .8fr}
.inrcy-site-v2 .inrcy-site-intro[data-page-opening="offer-collection"] .inrcy-program-art[data-paired="true"] figure:last-child{aspect-ratio:1/1}
.inrcy-site-v2 .inrcy-site-intro[data-page-opening="field-guide"][data-has-image="true"]{display:grid;grid-template-columns:1fr;align-items:end;padding-block:0;margin-block:clamp(20px,3vw,44px);isolation:isolate}
.inrcy-site-v2 [data-page-opening="field-guide"][data-has-image="true"]>.inrcy-program-art,.inrcy-site-v2 [data-page-opening="field-guide"][data-has-image="true"]>.inrcy-site-intro-copy{grid-area:1/1}
.inrcy-site-v2 [data-page-opening="field-guide"][data-has-image="true"]>.inrcy-site-intro-copy{align-self:end;width:min(62%,670px);margin:clamp(18px,3.8vw,56px);padding:clamp(24px,3.4vw,48px);background:var(--site-bg);color:var(--site-text)}
.inrcy-site-v2 [data-page-opening="field-guide"] .inrcy-program-art figure{aspect-ratio:2/1;min-height:440px}
.inrcy-site-v2 .inrcy-site-intro[data-page-opening="decision-guide"]{grid-template-columns:minmax(0,1.35fr) minmax(0,.65fr);align-items:start;padding-block:clamp(36px,5vw,70px)}
.inrcy-site-v2 [data-page-opening="decision-guide"] .inrcy-program-art{width:84%;justify-self:end}
.inrcy-site-v2 .inrcy-site-intro[data-page-opening="magazine"]{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(0,.75fr);grid-template-areas:"heading heading" "art deck";align-items:center;gap:clamp(23px,3vw,40px) 6%;padding-block:clamp(34px,4.2vw,60px) 0}
.inrcy-site-v2 [data-page-opening="magazine"]>.inrcy-site-intro-copy{display:contents}
.inrcy-site-v2 [data-page-opening="magazine"] .inrcy-program-heading{grid-area:heading}
.inrcy-site-v2 [data-page-opening="magazine"] .inrcy-program-deck{grid-area:deck}
.inrcy-site-v2 [data-page-opening="magazine"]>.inrcy-program-art{grid-area:art}
.inrcy-site-v2 [data-page-opening="magazine"] .inrcy-program-art figure{aspect-ratio:1.5;max-height:640px}
.inrcy-site-v2 [data-page-opening="magazine"][data-has-image="false"]{grid-template-areas:"heading deck"}
.inrcy-site-v2 [data-page-opening="magazine"] .inrcy-site-lead{margin-top:0}
.inrcy-site-v2 [data-page-opening="magazine"] h1{max-width:24ch;font-size:clamp(44px,6.4vw,97px)}
.inrcy-site-v2 [data-page-opening="magazine"] h1:after{display:none}
.inrcy-site-v2 .inrcy-site-intro[data-page-opening="services"]{grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr);border-bottom:1px solid var(--site-rule)}
.inrcy-site-v2 [data-page-opening="services"] .inrcy-program-art{width:86%;justify-self:end}
.inrcy-site-v2 .inrcy-site-intro[data-page-opening="service2"]{grid-template-columns:1fr;--program-aspect:2.8;gap:clamp(24px,3vw,44px)}
.inrcy-site-v2 [data-page-opening="service2"] .inrcy-program-art[data-paired="true"]{grid-template-columns:1.65fr 1fr;align-items:stretch}
.inrcy-site-v2 [data-page-opening="service2"] .inrcy-program-art[data-paired="true"] figure{height:clamp(170px,23vw,354px);aspect-ratio:auto}
.inrcy-site-v2 .inrcy-site-intro[data-page-opening="service3"]{grid-template-columns:minmax(0,.7fr) minmax(0,1.3fr);--program-aspect:3/4}
.inrcy-site-v2 [data-page-opening="service3"] .inrcy-program-art[data-paired="true"] figure:last-child{align-self:start;aspect-ratio:1/1;margin-top:12%}
.inrcy-site-v2 :is([data-page-opening="services"],[data-page-opening="service2"],[data-page-opening="service3"]) .inrcy-program-art figure[data-image-source="upload"] img{object-fit:contain}
.inrcy-site-v2 .inrcy-site-intro:is([data-page-opening="faq"],[data-page-opening="area"],[data-page-opening="approach"]){display:block;padding-block:clamp(32px,5vw,68px) clamp(18px,3vw,36px)}
.inrcy-site-v2 .inrcy-site-intro[data-page-opening="faq"]{margin-bottom:0}
.inrcy-site-v2 [data-page-opening="faq"]+.inrcy-site-sections{padding-top:0}
.inrcy-site-v2 [data-page-opening="faq"]+.inrcy-site-sections [data-layout="accordion"] summary{min-height:66px}
.inrcy-site-v2 [data-page-opening="area"]+.inrcy-site-area-map{margin-top:4px}
.inrcy-site-v2 .inrcy-site-intro[data-page-opening="contact"]{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,.86fr);align-items:start;border-bottom:1px solid var(--site-rule)}
.inrcy-site-v2 [data-page-opening="contact"]>.inrcy-site-contact-links{align-self:center;gap:0;min-width:0}
.inrcy-site-v2 [data-page-opening="contact"]>.inrcy-site-contact-links a{border:0;border-bottom:1px solid var(--site-rule);border-radius:0;padding:16px 0;background:transparent;color:inherit}
.inrcy-site-v2 [data-page-opening="contact"]>.inrcy-site-contact-links strong{font-size:clamp(18px,2.3vw,32px);overflow-wrap:anywhere}
.inrcy-site-v2 [data-page-opening="contact"]>.inrcy-program-art{grid-column:1/-1}
.inrcy-site-v2 .inrcy-site-intro[data-page-opening][data-has-image="false"]:not([data-page-opening="contact"],[data-page-opening="magazine"]){grid-template-columns:1fr}
.inrcy-site-v2 [data-page-opening="contact"]:not(:has(.inrcy-site-contact-links)){grid-template-columns:1fr}
.inrcy-site-v2 [data-page-opening]:is([data-page-opening="faq"],[data-page-opening="area"],[data-page-opening="contact"])>.inrcy-program-art{max-width:520px;margin-top:24px}
.inrcy-site-v2 [data-page-opening][data-local-surface="true"]{padding-inline:clamp(18px,3vw,48px)}
.inrcy-site-v2 [data-page-opening][data-local-surface="true"] .inrcy-program-deck{color:var(--block-text)}
.inrcy-site-v2 [data-layout] .inrcy-program-offers li:has(>a){display:block;min-height:0;padding:0}
.inrcy-site-v2 [data-layout] .inrcy-program-offers li>a{display:grid;grid-template-columns:minmax(0,1fr) 22px;gap:6px 12px;align-content:center;min-height:52px;padding:clamp(16px,2vw,28px);line-height:1.35}
.inrcy-site-v2 .inrcy-program-offers strong{font-family:var(--site-font-body);font-size:clamp(20px,2.2vw,31px);font-weight:550;letter-spacing:-.025em}
.inrcy-site-v2 .inrcy-program-offers svg{align-self:center;width:22px;height:22px}
.inrcy-site-v2 .inrcy-program-offers a>span{grid-column:1/-1;font-size:15px;line-height:1.5}
.inrcy-site-v2 .inrcy-program-offers a:is(:hover,:focus-visible) strong{text-decoration:underline;text-underline-offset:.2em}
.inrcy-site-v2 [data-layout="index"] .inrcy-program-offers li:before{content:none}
@media(max-width:780px){
 .inrcy-site-v2[data-program]{--site-gap:clamp(48px,12vw,76px)}
 .inrcy-site-v2[data-program] .inrcy-site-header{min-height:68px}
 .inrcy-site-v2[data-program] .inrcy-site-brand[data-logo-shape]{max-width:54%}
 .inrcy-site-v2 .inrcy-site-intro[data-page-opening]{display:flex;flex-direction:column;align-items:stretch;gap:24px;padding-block:34px}
 .inrcy-site-v2 .inrcy-site-intro[data-page-opening] h1{font-size:clamp(36px,9.7vw,64px);line-height:1.06}
 .inrcy-site-v2 [data-page-opening] .inrcy-site-kicker{margin-bottom:12px}
 .inrcy-site-v2 [data-page-opening] .inrcy-site-lead{margin-top:16px;font-size:16px;line-height:1.55}
 .inrcy-site-v2 [data-page-opening] .inrcy-site-cta{margin-top:20px}
 .inrcy-site-v2 [data-page-opening] .inrcy-program-art figure{max-height:400px}
 .inrcy-site-v2 .inrcy-site-intro[data-page-opening="local-guide"]>.inrcy-program-art{order:0}
 .inrcy-site-v2 [data-page-opening="local-guide"] .inrcy-program-art figure{aspect-ratio:1.7}
 .inrcy-site-v2 .inrcy-site-intro[data-page-opening="about"]>.inrcy-program-art{width:68%;align-self:end;order:0}
 .inrcy-site-v2 .inrcy-site-intro[data-page-opening="field-guide"][data-has-image="true"]{display:flex;gap:0;margin-block:22px 40px}
 .inrcy-site-v2 [data-page-opening="field-guide"][data-has-image="true"]>.inrcy-site-intro-copy{order:1;width:calc(100% - 24px);margin:-28px 0 0;padding:20px 14px 0;align-self:center}
 .inrcy-site-v2 [data-page-opening="field-guide"] .inrcy-program-art figure{min-height:0;aspect-ratio:1.35}
 .inrcy-site-v2 [data-page-opening="decision-guide"] .inrcy-program-art{width:70%;align-self:end}
 .inrcy-site-v2 [data-page-opening="decision-guide"] .inrcy-program-art figure{aspect-ratio:1/1}
 .inrcy-site-v2 .inrcy-site-intro[data-page-opening="magazine"]{display:grid;grid-template-columns:minmax(0,1fr);grid-template-areas:"heading" "art" "deck";gap:20px;padding-block:30px}
 .inrcy-site-v2 .inrcy-site-intro[data-page-opening="magazine"][data-has-image="false"]{grid-template-areas:"heading" "deck"}
 .inrcy-site-v2 [data-page-opening="magazine"] .inrcy-site-lead{margin:0}
 .inrcy-site-v2 [data-page-opening="magazine"] .inrcy-program-art figure{aspect-ratio:1.52}
 .inrcy-site-v2 [data-page-opening="services"] .inrcy-program-art{align-self:end;width:86%}
 .inrcy-site-v2 [data-page-opening="service2"] .inrcy-program-art[data-paired="true"] figure{height:clamp(115px,35vw,260px)}
 .inrcy-site-v2 [data-page-opening="service2"] .inrcy-program-art[data-paired="false"] figure{aspect-ratio:1.9}
 .inrcy-site-v2 .inrcy-site-intro:is([data-page-opening="faq"],[data-page-opening="area"]){padding-block:28px 16px}
 .inrcy-site-v2 .inrcy-site-intro[data-page-opening="contact"]{display:flex;padding-block:28px;gap:18px}
 .inrcy-site-v2 [data-page-opening="contact"]>.inrcy-site-contact-links{order:1;width:100%;align-self:stretch}
 .inrcy-site-v2 [data-page-opening="contact"]>.inrcy-program-art{order:2}
}
`;
