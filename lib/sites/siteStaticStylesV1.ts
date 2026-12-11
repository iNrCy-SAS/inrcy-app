/** The current publisher/preview CSS, preserved verbatim (LF), plus shared video layout. */
export const SITE_STATIC_BASE_CSS = String.raw`/* Visual edition 3 — native WordPress content, no external assets or scripts. */
body.inrcy-site-active{margin:0;overflow:auto;background:#111426}
body.inrcy-site-active .wp-site-blocks{padding:0;min-height:100dvh;height:auto;overflow:visible}
.inrcy-site,.inrcy-site *{box-sizing:border-box}
.inrcy-site{--site-radius:24px;min-height:100dvh;overflow-wrap:anywhere;color:var(--site-text);background:var(--site-bg);font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;font-size:16px;line-height:1.75;isolation:isolate}
.inrcy-site :where(h1,h2,p,ul){margin:0}
.inrcy-site a{color:inherit;text-decoration:none}
.inrcy-site a:focus-visible{outline:3px solid var(--site-text);outline-offset:6px;border-radius:4px}
.inrcy-site-header,.inrcy-site-footer,.inrcy-site main{width:min(1200px,calc(100% - 88px));margin-inline:auto}
.inrcy-site-header{display:flex;justify-content:space-between;align-items:center;gap:32px;padding-block:28px;border-bottom:1px solid color-mix(in srgb,var(--site-text) 13%,transparent)}
.inrcy-site-brand{display:flex;align-items:center;gap:13px;min-width:0;max-width:45%;font-size:clamp(18px,2vw,24px);font-weight:750;letter-spacing:-.04em;line-height:1.2}
.inrcy-site-brand>span:last-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.inrcy-site-mark{display:grid;place-items:center;flex:0 0 42px;width:42px;height:42px;border-radius:13px;background:var(--site-accent);color:var(--site-button-text);font-size:25px;font-weight:800;box-shadow:inset 0 1px 0 #ffffff35}
.inrcy-site nav ul{display:flex;flex-wrap:wrap;justify-content:flex-end;align-items:center;gap:12px 30px;list-style:none;padding:0}
.inrcy-site nav a{position:relative;font-size:13px;font-weight:550;letter-spacing:.015em}
.inrcy-site nav a[aria-current]:after{content:"";position:absolute;bottom:-9px;left:0;width:18px;height:3px;border-radius:4px;background:var(--site-accent)}
.inrcy-site nav li:last-child a{display:block;border:1px solid color-mix(in srgb,var(--site-text) 25%,transparent);padding:10px 19px;border-radius:999px}
.inrcy-site nav li:last-child a[aria-current]:after{display:none}
.inrcy-site-intro{display:grid;grid-template-columns:1.2fr 1fr;align-items:center;gap:7%;padding-block:clamp(52px,7vw,100px);min-height:530px}
.inrcy-site-intro-copy{min-width:0;position:relative;z-index:1}
.inrcy-site-kicker{display:flex;align-items:center;gap:12px;font-size:11px;font-weight:650;letter-spacing:.17em;text-transform:uppercase;max-width:100%}
.inrcy-site-kicker:before{content:"";flex:0 0 28px;height:1px;background:currentColor;opacity:.5}
.inrcy-site-intro h1{margin-top:24px;font-size:clamp(38px,4.7vw,66px);font-weight:650;line-height:1.09;letter-spacing:-.055em;text-wrap:balance;max-width:760px}
.inrcy-site-intro-copy>p{max-width:590px;margin-top:24px;font-size:clamp(15px,1.3vw,18px);line-height:1.85;opacity:.8}
.inrcy-site-cta{display:inline-flex;align-items:center;justify-content:center;gap:25px;margin-top:30px;padding:14px 23px;border:1px solid transparent;border-radius:999px;color:var(--site-button-text)!important;background:var(--site-accent);font-weight:650;font-size:14px;line-height:1.5;box-shadow:inset 0 1px 0 #ffffff30;transition:transform .18s ease,box-shadow .18s ease}
.inrcy-site-cta:hover{transform:translateY(-2px);box-shadow:0 8px 20px #00000014}
.inrcy-site-cta:after{content:"↗";font-size:19px;line-height:1}
.inrcy-site-cta>span{display:none}
.inrcy-site-art{position:relative;aspect-ratio:1/1.04;min-width:0;max-height:450px;overflow:hidden;border:1px solid color-mix(in srgb,var(--site-text) 12%,transparent);border-radius:calc(var(--site-radius) * 1.5);background:radial-gradient(ellipse at 30% 15%,color-mix(in srgb,var(--site-accent) 24%,var(--site-surface)),var(--site-surface) 75%);box-shadow:inset 0 1px 0 #ffffff18,0 30px 60px -45px #00000066}
.inrcy-site-art-grid{position:absolute;inset:0;background-image:linear-gradient(color-mix(in srgb,var(--site-card-text) 7%,transparent) 1px,transparent 1px),linear-gradient(90deg,color-mix(in srgb,var(--site-card-text) 7%,transparent) 1px,transparent 1px);background-size:45px 45px;mask-image:linear-gradient(140deg,#000,transparent 70%)}
.inrcy-site-art-ring{position:absolute;width:75%;height:75%;top:10%;left:20%;border:1px solid color-mix(in srgb,var(--site-accent) 45%,transparent);border-radius:50%;box-shadow:0 0 0 24px color-mix(in srgb,var(--site-accent) 4%,transparent),0 0 0 48px color-mix(in srgb,var(--site-accent) 3%,transparent)}
.inrcy-site-art-orbit{position:absolute;width:110%;height:45%;top:28%;left:-5%;border:1px solid color-mix(in srgb,var(--site-card-text) 30%,transparent);border-radius:50%;transform:rotate(-38deg)}
.inrcy-site-art-sculpture{position:absolute;width:40%;height:62%;top:14%;left:39%;border-radius:110px 110px 28px 28px;transform:rotate(22deg);background:linear-gradient(115deg,color-mix(in srgb,var(--site-accent) 12%,#ffffff) 1%,var(--site-accent) 32%,color-mix(in srgb,var(--site-accent) 65%,#000000) 100%);box-shadow:inset 2px 0 1px #ffffff90,inset -12px -10px 28px #00000024,20px 30px 30px #00000025}
.inrcy-site-art-tile{position:absolute;left:12%;top:47%;width:43%;aspect-ratio:1.12;padding:9%;border:1px solid color-mix(in srgb,var(--site-card-text) 20%,transparent);border-radius:20px;transform:rotate(-12deg);background:color-mix(in srgb,var(--site-surface) 92%,transparent);color:var(--site-card-text);box-shadow:0 16px 35px #00000015}
.inrcy-site-art-tile span{display:block;font-size:clamp(25px,4vw,48px);font-weight:650;line-height:1;letter-spacing:-.06em;margin-bottom:17%}
.inrcy-site-art-tile i{display:block;height:3px;margin-top:9%;width:80%;background:currentColor;opacity:.18;border-radius:5px}
.inrcy-site-art-tile i:nth-of-type(2){width:60%}
.inrcy-site-art-tile i:nth-of-type(3){width:38%}
.inrcy-site-art-spark{position:absolute;right:13%;top:13%;color:var(--site-card-text);font-size:36px;font-weight:400}
.inrcy-site-art-caption{position:absolute;left:9%;right:9%;bottom:6%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--site-card-text);opacity:.55;font-size:10px;font-weight:650;letter-spacing:.18em;text-transform:uppercase}
.inrcy-site-art[data-photo="true"]{background:var(--site-surface)}
.inrcy-site-art[data-photo="true"]>img{display:block;width:100%;height:100%;object-fit:cover;position:absolute;inset:0}
.inrcy-site-gallery{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px;margin-top:8px}
.inrcy-site-gallery>figure{position:relative;min-width:0;margin:0;aspect-ratio:4/3;overflow:hidden;border-radius:var(--site-radius);border:1px solid color-mix(in srgb,var(--site-text) 12%,transparent);background:var(--site-surface)}
.inrcy-site-gallery>figure:first-child:last-child{grid-column:1/-1;aspect-ratio:2.5}
.inrcy-site-gallery img{display:block;position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.inrcy-site-sections{display:grid;grid-template-columns:1fr;gap:24px;padding-bottom:80px}
.inrcy-project-section,.inrcy-site-section{position:relative;min-width:0;padding:clamp(28px,4.6vw,60px);border:1px solid color-mix(in srgb,var(--site-card-text) 12%,transparent);border-radius:var(--site-radius);background:var(--site-surface);color:var(--site-card-text)}
.inrcy-project-section h2,.inrcy-site-section h2{max-width:830px;font-size:clamp(27px,3vw,42px);line-height:1.17;letter-spacing:-.04em;font-weight:650;text-wrap:balance}
.inrcy-project-section>p,.inrcy-site-body{max-width:760px;margin-top:20px;white-space:pre-line;font-size:16px;line-height:1.85;opacity:.82}
.inrcy-project-section ul,.inrcy-site-items{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px;padding:0;list-style:none;margin-top:32px}
.inrcy-project-section li,.inrcy-site-items li{position:relative;min-width:0;padding:27px 24px;border:1px solid color-mix(in srgb,var(--site-card-text) 11%,transparent);border-radius:calc(var(--site-radius) * .6);font-size:15px;line-height:1.75;background:color-mix(in srgb,var(--site-card-text) 3%,transparent)}
.inrcy-project-section li:before{content:"";display:block;width:25px;height:25px;margin-bottom:22px;border:1px solid currentColor;border-radius:50%;opacity:.5;background:radial-gradient(circle,currentColor 0 2px,transparent 3px)}
.inrcy-project-section[data-section="hero"]{display:grid;grid-template-columns:1fr 1fr;align-items:start;gap:24px 8%;border-radius:0;background:transparent;color:var(--site-text);border:0;border-top:1px solid color-mix(in srgb,var(--site-text) 15%,transparent);border-bottom:1px solid color-mix(in srgb,var(--site-text) 15%,transparent);padding:48px 0}
.inrcy-project-section[data-section="hero"]>p{margin-top:0}
.inrcy-project-section[data-section="hero"]>ul{grid-column:1/-1;margin-top:0}
.inrcy-project-section[data-section="hero"]>.inrcy-site-cta{justify-self:start;margin-top:0}
.inrcy-project-section[data-section="story"]{padding-block:clamp(36px,6vw,80px);background:transparent;color:var(--site-text);border-color:transparent}
.inrcy-project-section[data-section="story"] h2{max-width:820px;font-size:clamp(32px,3.8vw,52px)}
.inrcy-project-section[data-section="story"]>p{max-width:680px;margin-left:auto}
.inrcy-project-section[data-section="process"] ul{gap:0;border-top:1px solid color-mix(in srgb,var(--site-card-text) 18%,transparent)}
.inrcy-project-section[data-section="process"] li{padding-left:0;margin-right:28px;border:0;border-radius:0;background:transparent}
.inrcy-project-section[data-section="process"] li:before{border-radius:4px;width:14px;height:14px;transform:rotate(45deg);background:transparent}
.inrcy-project-section[data-section="cta"]{background:var(--site-accent);color:var(--site-button-text);border-color:transparent;padding-block:clamp(40px,6vw,76px)}
.inrcy-project-section[data-section="cta"] h2{max-width:840px;font-size:clamp(32px,4.5vw,58px)}
.inrcy-project-section[data-section="cta"] .inrcy-site-cta{border-color:currentColor;background:transparent;color:inherit!important;box-shadow:none}
.inrcy-project-section[data-section="contact"]{background:transparent;color:var(--site-text);border-color:color-mix(in srgb,var(--site-text) 18%,transparent)}
.inrcy-site-contact{display:flex;flex-wrap:wrap;gap:15px 40px;padding:24px 4px;font-size:clamp(18px,2.5vw,30px);font-weight:550}
.inrcy-site-footer{display:flex;justify-content:space-between;gap:24px;padding-block:30px;border-top:1px solid color-mix(in srgb,var(--site-text) 15%,transparent);font-size:13px}
.inrcy-site-footer>a{font-weight:650}.inrcy-site-footer>span{opacity:.55}
.inrcy-site-skip{position:fixed;z-index:100;top:10px;left:10px;padding:10px 16px;border-radius:8px;color:var(--site-button-text)!important;background:var(--site-accent);transform:translateY(-200%)}
.inrcy-site-skip:focus{transform:none}
/* A distinct visual rhythm follows the professional's chosen character. */
.inrcy-site[data-tone="premium"]{--site-radius:4px}
.inrcy-site[data-tone="premium"] :where(h1,h2){font-family:Georgia,"Times New Roman",serif;font-weight:400;letter-spacing:-.035em}
.inrcy-site[data-tone="premium"] .inrcy-site-intro h1{font-size:clamp(42px,5.1vw,72px);line-height:1.05}
.inrcy-site[data-tone="premium"] .inrcy-site-mark{border-radius:50%;font-family:Georgia,"Times New Roman",serif;font-weight:400}
.inrcy-site[data-tone="premium"] .inrcy-site-art{border-radius:48% 48% 4px 4px}
.inrcy-site[data-tone="premium"] .inrcy-site-art-tile{border-radius:2px;transform:rotate(-5deg)}
.inrcy-site[data-tone="premium"] .inrcy-site-art-sculpture{border-radius:100px 100px 4px 4px;transform:rotate(0)}
.inrcy-site[data-tone="premium"] .inrcy-site-art-grid{display:none}
.inrcy-site[data-tone="warm"]{--site-radius:30px}
.inrcy-site[data-tone="warm"] .inrcy-site-art{border-radius:45% 45% 30px 30px}
.inrcy-site[data-tone="warm"] .inrcy-site-art-sculpture{width:53%;height:56%;left:35%;top:22%;border-radius:90% 15% 70% 20%;transform:rotate(-18deg)}
.inrcy-site[data-tone="warm"] .inrcy-site-art-ring{border-radius:48% 52% 38% 62%;transform:rotate(20deg)}
.inrcy-site[data-tone="warm"] .inrcy-site-art-tile{border-radius:25px 25px 45px 25px;transform:rotate(7deg)}
.inrcy-site[data-tone="fun"]{--site-radius:20px}
.inrcy-site[data-tone="fun"] :where(h1,h2){font-weight:800;letter-spacing:-.055em}
.inrcy-site[data-tone="fun"] .inrcy-site-art{border-radius:26px 90px 26px 90px}
.inrcy-site[data-tone="fun"] .inrcy-site-art-sculpture{border-radius:30%;transform:rotate(35deg)}
.inrcy-site[data-tone="fun"] .inrcy-site-art-spark{font-size:70px;top:9%;right:9%;color:var(--site-accent);text-shadow:1px 1px var(--site-card-text)}
.inrcy-site[data-tone="direct"]{--site-radius:8px}
.inrcy-site[data-tone="direct"] .inrcy-site-art{border-radius:8px}
.inrcy-site[data-tone="direct"] .inrcy-site-art-sculpture{border-radius:4px;transform:rotate(-12deg)}
.inrcy-site[data-tone="direct"] .inrcy-site-mark,.inrcy-site[data-tone="direct"] .inrcy-site-cta{border-radius:8px}
.inrcy-site[data-page]:not([data-page="home"]) .inrcy-site-intro{grid-template-columns:1fr;min-height:0;padding-block:64px 56px}
.inrcy-site[data-page]:not([data-page="home"]) .inrcy-site-intro-copy{max-width:880px}
.inrcy-site[data-page]:not([data-page="home"]) .inrcy-site-art{display:none}
@media(min-width:1450px){.inrcy-site-intro h1{font-size:70px}.inrcy-site[data-tone="premium"] .inrcy-site-intro h1{font-size:76px}}
@media(max-width:900px){.inrcy-site-header,.inrcy-site-footer,.inrcy-site main{width:calc(100% - 56px)}.inrcy-site-header{gap:22px}.inrcy-site nav ul{gap:12px 20px}.inrcy-site-intro{gap:5%;min-height:440px}.inrcy-site-intro h1{font-size:42px}.inrcy-site-art{aspect-ratio:1/1.2}.inrcy-project-section ul,.inrcy-site-items{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:620px){.inrcy-site-header,.inrcy-site-footer,.inrcy-site main{width:calc(100% - 36px)}.inrcy-site-header{flex-direction:column;align-items:flex-start;gap:22px;padding-block:24px}.inrcy-site-brand{max-width:100%;font-size:20px}.inrcy-site nav{max-width:100%;width:100%}.inrcy-site nav ul{justify-content:flex-start;gap:13px 20px}.inrcy-site nav a{font-size:12px}.inrcy-site nav li:last-child{margin-left:auto}.inrcy-site nav li:last-child a{padding:6px 12px}.inrcy-site-intro{grid-template-columns:1fr;padding-block:40px 32px;gap:32px;min-height:0}.inrcy-site-intro h1{font-size:clamp(36px,9vw,46px);margin-top:20px}.inrcy-site[data-tone="premium"] .inrcy-site-intro h1{font-size:clamp(40px,10vw,50px)}.inrcy-site-intro-copy>p{font-size:15px;margin-top:20px}.inrcy-site-art{aspect-ratio:1.5;max-height:280px}.inrcy-site-art-tile{padding:6%;top:33%;width:33%;aspect-ratio:1.2}.inrcy-site-art-tile span{font-size:30px}.inrcy-site-art-sculpture{height:80%;width:30%;left:50%;top:2%}.inrcy-site-art-caption{bottom:7%}.inrcy-site[data-tone="warm"] .inrcy-site-art{border-radius:70px 70px 25px 25px}.inrcy-site[data-tone="premium"] .inrcy-site-art{border-radius:110px 110px 4px 4px}.inrcy-site[data-tone="warm"] .inrcy-site-art-sculpture{top:12%;height:70%;width:40%;left:43%}.inrcy-site-sections{gap:18px;padding-bottom:40px}.inrcy-project-section,.inrcy-site-section{padding:29px 23px}.inrcy-project-section[data-section="hero"]{grid-template-columns:1fr;padding:32px 0;gap:18px}.inrcy-project-section[data-section="story"]{padding:32px 4px}.inrcy-project-section[data-section="hero"]>p{margin-top:0}.inrcy-project-section>p{font-size:15px}.inrcy-project-section ul,.inrcy-site-items{grid-template-columns:1fr;gap:12px;margin-top:24px}.inrcy-project-section li,.inrcy-site-items li{padding:20px}.inrcy-project-section li:before{width:20px;height:20px;margin-bottom:14px}.inrcy-project-section[data-section="process"] li{margin-right:0;border-bottom:1px solid color-mix(in srgb,var(--site-card-text) 12%,transparent)}.inrcy-project-section[data-section="cta"]{padding-block:36px}.inrcy-site[data-page]:not([data-page="home"]) .inrcy-site-intro{padding-block:40px 32px}.inrcy-site-footer{padding-block:24px}}
@media(prefers-reduced-motion:reduce){.inrcy-site *{scroll-behavior:auto!important;transition:none!important}}
@media(max-width:620px){.inrcy-site-gallery{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.inrcy-site-gallery>figure:first-child{grid-column:1/-1;aspect-ratio:1.55}.inrcy-site-contact a{border-bottom:1px solid color-mix(in srgb,var(--site-text) 35%,transparent)}}

/* Agency compositions: each art direction has its own hierarchy and rhythm. */
.inrcy-site{--site-rule:color-mix(in srgb,var(--site-text) 16%,transparent);--site-hairline:color-mix(in srgb,var(--site-text) 9%,transparent)}
.inrcy-site-header{padding-block:30px}
.inrcy-site-brand{letter-spacing:-.045em}
.inrcy-site nav a{font-size:12px;letter-spacing:.025em}
.inrcy-site-intro h1{max-width:950px;text-wrap:balance}
.inrcy-site-intro-copy>p{max-width:54ch;text-wrap:pretty;opacity:1}
.inrcy-site-kicker{font-size:10px;letter-spacing:.2em}
.inrcy-site-sections{gap:38px;padding-bottom:100px}
.inrcy-project-section{scroll-margin-top:28px}
.inrcy-project-section>p{max-width:66ch;text-wrap:pretty;opacity:1}
.inrcy-project-section[data-section="values"] li{background:transparent;border:0;border-left:1px solid currentColor;border-radius:0;padding:4px 24px;opacity:.92}
.inrcy-project-section[data-section="values"] li:before{display:none}
.inrcy-site-gallery{gap:24px}
.inrcy-site-gallery>figure{aspect-ratio:4/5}
.inrcy-site-gallery>figure:nth-child(3n+2){margin-top:42px}
.inrcy-site-video{margin:0;overflow:hidden;border-radius:var(--site-radius);background:var(--site-surface)}
.inrcy-site-video video{display:block;width:100%;height:auto;max-height:680px}
.inrcy-site-video figcaption{padding:16px 20px;font-size:12px;opacity:.7}
.inrcy-site-footer{padding-block:35px;font-size:12px;letter-spacing:.02em}

/* Editorial: a spacious magazine composition, fine rules and large serif type. */
.inrcy-site[data-tone="premium"]{--site-radius:2px}
.inrcy-site[data-tone="premium"] .inrcy-site-header{padding-block:34px}
.inrcy-site[data-tone="premium"] .inrcy-site-mark{background:transparent;color:var(--site-text);border:1px solid var(--site-rule);border-radius:0;font-size:28px}
.inrcy-site[data-tone="premium"] .inrcy-site-intro{grid-template-columns:1.28fr .9fr;gap:8%;padding-block:84px 104px;align-items:center}
.inrcy-site[data-tone="premium"] .inrcy-site-intro h1{font-size:clamp(46px,6.1vw,86px);line-height:1.02;letter-spacing:-.055em;font-family:"Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif}
.inrcy-site[data-tone="premium"] .inrcy-site-intro-copy>p{font-size:16px;line-height:1.95;max-width:44ch}
.inrcy-site[data-tone="premium"] .inrcy-site-art{aspect-ratio:4/5;max-height:570px;border-radius:2px;box-shadow:none;border:0;transform:translateY(25px)}
.inrcy-site[data-tone="premium"] .inrcy-site-art[data-photo="true"]:after{content:"";position:absolute;inset:12px;border:1px solid #ffffff50;pointer-events:none}
.inrcy-site[data-tone="premium"] .inrcy-site-cta{border-radius:0;padding:14px 0;background:transparent;color:var(--site-text)!important;border-bottom:1px solid var(--site-text);gap:44px;box-shadow:none}
.inrcy-site[data-tone="premium"] .inrcy-project-section{border:0;border-top:1px solid var(--site-rule);padding:56px 0;background:transparent;color:var(--site-text)}
.inrcy-site[data-tone="premium"] .inrcy-project-section h2{max-width:780px;font-size:clamp(32px,4vw,55px)}
.inrcy-site[data-tone="premium"] .inrcy-project-section[data-section="services"]>p{margin-left:auto;width:min(100%,620px)}
.inrcy-site[data-tone="premium"] .inrcy-project-section li{padding:26px 26px 12px 0;border:0;border-top:1px solid var(--site-rule);border-radius:0;background:transparent}
.inrcy-site[data-tone="premium"] .inrcy-project-section li:before{width:7px;height:7px;margin-bottom:24px;border:0;border-radius:0;background:var(--site-accent)}
.inrcy-site[data-tone="premium"] .inrcy-project-section[data-section="cta"]{padding:70px 7%;background:var(--site-surface);color:var(--site-card-text);border:0}
.inrcy-site[data-tone="premium"] .inrcy-site-gallery{gap:28px}
.inrcy-site[data-tone="premium"] .inrcy-site-gallery>figure{border-radius:0;border:0}

/* Organic: generous imagery, warm surfaces and softer, flowing proportions. */
.inrcy-site[data-tone="warm"]{--site-radius:32px}
.inrcy-site[data-tone="warm"] .inrcy-site-header{border-bottom:0;padding-block:28px}
.inrcy-site[data-tone="warm"] .inrcy-site-intro{grid-template-columns:1fr 1.08fr;gap:7%;min-height:640px;padding-block:56px 86px}
.inrcy-site[data-tone="warm"] .inrcy-site-intro h1{font-size:clamp(42px,5.2vw,74px);font-family:"Iowan Old Style",Georgia,serif;font-weight:400;line-height:1.08;letter-spacing:-.045em}
.inrcy-site[data-tone="warm"] .inrcy-site-art{aspect-ratio:5/6;max-height:580px;border-radius:46% 46% 22px 22px;border:0;box-shadow:18px 22px 0 -7px color-mix(in srgb,var(--site-accent) 15%,var(--site-bg))}
.inrcy-site[data-tone="warm"] .inrcy-project-section{border:0;padding:clamp(34px,5.2vw,72px);border-radius:38px}
.inrcy-site[data-tone="warm"] .inrcy-project-section[data-section="story"]{padding-inline:7%;background:transparent}
.inrcy-site[data-tone="warm"] .inrcy-project-section[data-section="story"] h2{font-family:Georgia,serif;font-weight:400;font-size:clamp(34px,4.4vw,60px)}
.inrcy-site[data-tone="warm"] .inrcy-project-section li{border:0;border-radius:22px;background:color-mix(in srgb,var(--site-card-text) 4%,transparent);padding:30px}
.inrcy-site[data-tone="warm"] .inrcy-project-section[data-section="cta"]{border-radius:72px 24px 72px 24px}
.inrcy-site[data-tone="warm"] .inrcy-site-gallery>figure:first-child{border-radius:50% 50% 24px 24px}
.inrcy-site[data-tone="warm"] .inrcy-site-gallery>figure:nth-child(3n){border-radius:24px 24px 50% 24px}

/* Bold: a graphic, confident composition with oversized type and broad bands. */
.inrcy-site[data-tone="fun"]{--site-radius:10px}
.inrcy-site[data-tone="fun"] .inrcy-site-header{border-bottom:2px solid var(--site-text)}
.inrcy-site[data-tone="fun"] .inrcy-site-mark{border-radius:8px;transform:rotate(-5deg)}
.inrcy-site[data-tone="fun"] .inrcy-site-intro{grid-template-columns:1.4fr 1fr;gap:4%;padding-block:72px 90px;min-height:610px}
.inrcy-site[data-tone="fun"] .inrcy-site-intro h1{font-size:clamp(48px,6.8vw,98px);font-weight:850;line-height:.98;letter-spacing:-.065em}
.inrcy-site[data-tone="fun"] .inrcy-site-intro-copy>p{font-size:17px;line-height:1.7;max-width:46ch}
.inrcy-site[data-tone="fun"] .inrcy-site-art{aspect-ratio:4/5;max-height:550px;border-radius:10px 100px 10px 10px;border:0;box-shadow:12px 12px 0 var(--site-accent)}
.inrcy-site[data-tone="fun"] .inrcy-site-cta{border-radius:8px;font-size:15px;padding:17px 25px;gap:32px}
.inrcy-site[data-tone="fun"] .inrcy-project-section{border:0;border-radius:10px;padding:clamp(32px,5vw,68px)}
.inrcy-site[data-tone="fun"] .inrcy-project-section h2{font-size:clamp(34px,4.8vw,64px);font-weight:800;line-height:1.06;letter-spacing:-.05em}
.inrcy-site[data-tone="fun"] .inrcy-project-section[data-section="services"] ul{gap:12px}
.inrcy-site[data-tone="fun"] .inrcy-project-section li{border:0;border-radius:8px;background:color-mix(in srgb,var(--site-card-text) 6%,transparent);padding:28px}
.inrcy-site[data-tone="fun"] .inrcy-project-section li:before{width:16px;height:16px;border-radius:3px;transform:rotate(-12deg);background:transparent}
.inrcy-site[data-tone="fun"] .inrcy-project-section[data-section="cta"]{padding-block:76px}
.inrcy-site[data-tone="fun"] .inrcy-project-section[data-section="cta"] h2{max-width:900px}
.inrcy-site[data-tone="fun"] .inrcy-site-gallery{grid-template-columns:1.2fr 1fr 1fr;gap:14px}

/* Precise: architectural alignment, disciplined rules and a clear service grid. */
.inrcy-site[data-tone="direct"]{--site-radius:0px}
.inrcy-site[data-tone="direct"] .inrcy-site-mark{border-radius:0}
.inrcy-site[data-tone="direct"] .inrcy-site-header{padding-block:26px}
.inrcy-site[data-tone="direct"] .inrcy-site-intro{grid-template-columns:1fr 1fr;gap:7%;padding-block:76px 88px;min-height:600px}
.inrcy-site[data-tone="direct"] .inrcy-site-intro h1{font-size:clamp(42px,5.2vw,74px);line-height:1.06;font-weight:650;letter-spacing:-.055em}
.inrcy-site[data-tone="direct"] .inrcy-site-art{aspect-ratio:1/1;max-height:540px;border-radius:0;box-shadow:none;border:0}
.inrcy-site[data-tone="direct"] .inrcy-site-cta{border-radius:0;padding:15px 24px}
.inrcy-site[data-tone="direct"] .inrcy-project-section{display:grid;grid-template-columns:1fr 1.15fr;column-gap:9%;border:0;border-top:1px solid var(--site-rule);border-radius:0;background:transparent;color:var(--site-text);padding:48px 0}
.inrcy-site[data-tone="direct"] .inrcy-project-section h2{font-size:clamp(28px,3.2vw,42px);line-height:1.15}
.inrcy-site[data-tone="direct"] .inrcy-project-section>p{margin:0}
.inrcy-site[data-tone="direct"] .inrcy-project-section ul{grid-column:1/-1;gap:0;margin-top:35px;border-top:1px solid var(--site-rule)}
.inrcy-site[data-tone="direct"] .inrcy-project-section li{border:0;border-right:1px solid var(--site-rule);border-radius:0;background:transparent;padding:28px 28px 18px 0;margin-right:28px}
.inrcy-site[data-tone="direct"] .inrcy-project-section li:last-child{border-right:0}
.inrcy-site[data-tone="direct"] .inrcy-project-section li:before{height:3px;width:26px;border:0;border-radius:0;background:var(--site-accent)}
.inrcy-site[data-tone="direct"] .inrcy-project-section>.inrcy-site-cta{grid-column:2;justify-self:start}
.inrcy-site[data-tone="direct"] .inrcy-project-section[data-section="cta"]{display:block;background:var(--site-accent);color:var(--site-button-text);padding:64px 7%;border:0}
.inrcy-site[data-tone="direct"] .inrcy-site-gallery{gap:18px}

/* Studio: a centred editorial masthead followed by a cinematic wide image. */
.inrcy-site[data-tone="serious"]{--site-radius:18px}
.inrcy-site[data-tone="serious"] .inrcy-site-intro{grid-template-columns:1fr;gap:48px;padding-block:66px 80px;min-height:0}
.inrcy-site[data-tone="serious"] .inrcy-site-intro-copy{width:min(100%,940px);margin-inline:auto;text-align:center}
.inrcy-site[data-tone="serious"] .inrcy-site-kicker{justify-content:center}
.inrcy-site[data-tone="serious"] .inrcy-site-intro h1{font-size:clamp(42px,5.7vw,80px);line-height:1.07;letter-spacing:-.055em;margin-inline:auto}
.inrcy-site[data-tone="serious"] .inrcy-site-intro-copy>p{margin-inline:auto;font-size:17px;max-width:63ch}
.inrcy-site[data-tone="serious"] .inrcy-site-art{width:100%;aspect-ratio:2.35;max-height:520px;border-radius:20px;box-shadow:none;border:0}
.inrcy-site[data-tone="serious"] .inrcy-project-section[data-section="story"]{display:grid;grid-template-columns:1.05fr 1fr;align-items:start;gap:9%;padding:50px 0}
.inrcy-site[data-tone="serious"] .inrcy-project-section[data-section="story"]>p{margin:0}
.inrcy-site[data-tone="serious"] .inrcy-project-section[data-section="story"] ul{grid-column:1/-1}
.inrcy-site[data-tone="serious"] .inrcy-project-section[data-section="services"]{padding-block:64px}
.inrcy-site[data-tone="serious"] .inrcy-project-section[data-section="cta"]{text-align:center;padding:76px 9%}
.inrcy-site[data-tone="serious"] .inrcy-project-section[data-section="cta"] :where(h2,p){margin-inline:auto}
.inrcy-site[data-tone="serious"] .inrcy-site-gallery{grid-template-columns:repeat(2,minmax(0,1fr));gap:26px}
.inrcy-site[data-tone="serious"] .inrcy-site-gallery>figure{aspect-ratio:5/4;margin-top:0}

/* Interior pages use their own quieter introduction without recycling the home image. */
.inrcy-site[data-tone][data-page]:not([data-page="home"]) .inrcy-site-intro{grid-template-columns:1fr;min-height:0;padding-block:65px 58px;gap:0}
.inrcy-site[data-tone][data-page]:not([data-page="home"]) .inrcy-site-intro-copy{max-width:920px;margin-inline:0;text-align:left}
.inrcy-site[data-tone][data-page]:not([data-page="home"]) .inrcy-site-intro h1{font-size:clamp(40px,5vw,66px);margin-inline:0}
.inrcy-site[data-tone][data-page]:not([data-page="home"]) .inrcy-site-intro-copy>p{margin-inline:0}
.inrcy-site[data-tone][data-page]:not([data-page="home"]) .inrcy-site-kicker{justify-content:flex-start}

@media(max-width:900px){
 .inrcy-site[data-tone] .inrcy-site-intro{gap:6%;min-height:0;padding-block:54px 66px}
 .inrcy-site[data-tone] .inrcy-site-intro h1{font-size:clamp(38px,6vw,62px)}
 .inrcy-site[data-tone="serious"] .inrcy-site-intro{gap:34px}
 .inrcy-site[data-tone="premium"] .inrcy-site-art{transform:none}
 .inrcy-site[data-tone="direct"] .inrcy-project-section{column-gap:6%}
}
@media(max-width:620px){
 .inrcy-site[data-tone] .inrcy-site-header{padding-block:23px}
 .inrcy-site[data-tone] .inrcy-site-intro{grid-template-columns:1fr;gap:30px;min-height:0;padding-block:36px 46px}
 .inrcy-site[data-tone] .inrcy-site-intro h1{font-size:clamp(36px,10.5vw,49px);line-height:1.08}
 .inrcy-site[data-tone="fun"] .inrcy-site-intro h1{font-size:clamp(39px,11vw,53px)}
 .inrcy-site[data-tone] .inrcy-site-intro-copy>p{font-size:15px;line-height:1.85}
 .inrcy-site[data-tone] .inrcy-site-art{aspect-ratio:1.4;max-height:340px;transform:none}
 .inrcy-site[data-tone="premium"] .inrcy-site-art{aspect-ratio:5/4}
 .inrcy-site[data-tone="warm"] .inrcy-site-art{border-radius:100px 100px 22px 22px;box-shadow:9px 10px 0 -4px color-mix(in srgb,var(--site-accent) 15%,var(--site-bg))}
 .inrcy-site[data-tone="fun"] .inrcy-site-art{border-radius:8px 55px 8px 8px;box-shadow:6px 6px 0 var(--site-accent);width:calc(100% - 6px)}
 .inrcy-site[data-tone="serious"] .inrcy-site-intro-copy{text-align:left}
 .inrcy-site[data-tone="serious"] .inrcy-site-kicker{justify-content:flex-start}
 .inrcy-site[data-tone] .inrcy-site-sections{gap:22px;padding-bottom:44px}
 .inrcy-site[data-tone] .inrcy-project-section{display:block;padding:32px 23px}
 .inrcy-site[data-tone="premium"] .inrcy-project-section,.inrcy-site[data-tone="direct"] .inrcy-project-section{padding:32px 0}
 .inrcy-site[data-tone] .inrcy-project-section h2{font-size:clamp(28px,8vw,38px)}
 .inrcy-site[data-tone] .inrcy-project-section>p{margin-top:18px;width:auto}
 .inrcy-site[data-tone] .inrcy-project-section ul{grid-template-columns:1fr;gap:12px;margin-top:24px}
 .inrcy-site[data-tone] .inrcy-project-section li{padding:22px;margin:0}
 .inrcy-site[data-tone="premium"] .inrcy-project-section li,.inrcy-site[data-tone="direct"] .inrcy-project-section li{padding:22px 0;border-right:0}
 .inrcy-site[data-tone="warm"] .inrcy-project-section[data-section="cta"]{border-radius:42px 18px 42px 18px}
 .inrcy-site[data-tone] .inrcy-project-section[data-section="cta"]{padding:40px 24px;text-align:left}
 .inrcy-site[data-tone] .inrcy-site-gallery{grid-template-columns:repeat(2,minmax(0,1fr));gap:13px}
 .inrcy-site[data-tone] .inrcy-site-gallery>figure{margin-top:0;aspect-ratio:4/5}
 .inrcy-site[data-tone] .inrcy-site-gallery>figure:first-child{grid-column:1/-1;aspect-ratio:1.45}
 .inrcy-site[data-tone][data-page]:not([data-page="home"]) .inrcy-site-intro{padding-block:40px 32px}
 .inrcy-site[data-tone][data-page]:not([data-page="home"]) .inrcy-site-intro h1{font-size:clamp(36px,10vw,46px)}
}
`;
const SITE_STATIC_MEDIA_CSS = "\n/* Shared video layout, previously confined to the dashboard preview. */\n.inrcy-site-video{margin:0;min-width:0}.inrcy-site-video video{display:block;width:100%;height:auto;max-height:70vh;border-radius:var(--site-radius);background:#080b14}.inrcy-site-video figcaption{margin-top:10px;font-size:12px;opacity:.65}\n";

export const SITE_STATIC_ART_CSS = String.raw`/* Composition vocabulary v1. All selectors are inert on immutable legacy projects. */
.inrcy-site[data-art-version="1"]{--art-gap:76px;--art-heading:Georgia,"Times New Roman",serif;--art-body:-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;font-family:var(--art-body)}
.inrcy-site[data-art-version] :where(h1,h2){font-family:var(--art-heading);font-weight:400;text-wrap:balance}
.inrcy-site[data-art-version][data-typography="modern-sans"]{--art-heading:-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif}
.inrcy-site[data-art-version][data-typography="architectural"]{--art-heading:"Arial Narrow","Helvetica Neue",Arial,sans-serif;--art-body:"Helvetica Neue",Arial,sans-serif}
.inrcy-site[data-art-version][data-typography="modern-sans"] :where(h1,h2){font-weight:650;letter-spacing:-.055em}
.inrcy-site[data-art-version][data-typography="architectural"] :where(h1,h2){font-weight:700;letter-spacing:-.06em;line-height:1.04}
.inrcy-site[data-art-version][data-spacing="airy"]{--art-gap:104px}
.inrcy-site[data-art-version][data-spacing="compact"]{--art-gap:48px}
.inrcy-site[data-art-version] .inrcy-site-sections{gap:var(--art-gap);padding-bottom:var(--art-gap)}
.inrcy-site[data-art-version] .inrcy-site-intro{padding-block:var(--art-gap);min-height:0}
.inrcy-site[data-art-version] .inrcy-site-intro-copy{width:auto;max-width:none;text-align:left;margin:0}
.inrcy-site[data-art-version] .inrcy-site-intro h1{max-width:16ch;margin-inline:0;font-size:clamp(46px,6.3vw,86px);line-height:1.03}
.inrcy-site[data-art-version] .inrcy-site-intro-copy>p{margin-inline:0;max-width:46ch}
.inrcy-site[data-art-version] .inrcy-site-kicker{justify-content:flex-start}
.inrcy-site[data-art-version] .inrcy-site-art{max-height:620px;box-shadow:none;transform:none}
.inrcy-site[data-art-version] .inrcy-site-art[data-photo] img{object-position:center}
.inrcy-site[data-art-version][data-image-position="top"] .inrcy-site-art img{object-position:center top}
.inrcy-site[data-art-version][data-image-position="bottom"] .inrcy-site-art img{object-position:center bottom}
.inrcy-site[data-art-version][data-image-frame="square"] .inrcy-site-art{border-radius:0}
.inrcy-site[data-art-version][data-image-frame="arch"] .inrcy-site-art{border-radius:48% 48% 4px 4px}
.inrcy-site[data-art-version][data-image-frame="soft"] .inrcy-site-art{border-radius:24px}
.inrcy-site[data-art-version][data-page="home"][data-hero-layout="split"] .inrcy-site-intro{display:grid;grid-template-columns:1.1fr 1fr;gap:8%;align-items:center}
.inrcy-site[data-art-version][data-page="home"][data-hero-layout="split"] .inrcy-site-art{aspect-ratio:4/5;width:100%}
.inrcy-site[data-art-version][data-page="home"][data-hero-layout="editorial"] .inrcy-site-intro{display:grid;grid-template-columns:1.4fr .7fr;gap:8%;align-items:end;padding-block:90px 112px}
.inrcy-site[data-art-version][data-page="home"][data-hero-layout="editorial"] .inrcy-site-intro h1{font-size:clamp(52px,7vw,96px);max-width:12ch}
.inrcy-site[data-art-version][data-page="home"][data-hero-layout="editorial"] .inrcy-site-art{width:100%;aspect-ratio:3/4;margin-bottom:12px}
.inrcy-site[data-art-version][data-page="home"][data-hero-layout="fullbleed"] .inrcy-site-intro{position:relative;display:flex;align-items:flex-end;min-height:670px;isolation:isolate;padding:42px;margin-block:36px 94px;border-radius:26px;overflow:hidden}
.inrcy-site[data-art-version][data-page="home"][data-hero-layout="fullbleed"] .inrcy-site-art{position:absolute;inset:0;width:100%;height:100%;max-height:none;aspect-ratio:auto;border-radius:0;z-index:-1}
.inrcy-site[data-art-version][data-page="home"][data-hero-layout="fullbleed"] .inrcy-site-intro-copy{position:relative;z-index:1;width:min(620px,58%);padding:38px;background:var(--site-bg);color:var(--site-text);border-radius:14px}
.inrcy-site[data-art-version][data-page="home"][data-hero-layout="fullbleed"] .inrcy-site-intro h1{font-size:clamp(44px,4.7vw,66px);max-width:14ch}
.inrcy-site[data-art-version] .inrcy-project-section[data-layout]{display:block;width:100%;margin:0;padding:0;border:0;border-radius:0;background:transparent;color:var(--site-text)}
.inrcy-site[data-art-version] .inrcy-project-section[data-layout] h2{max-width:20ch;font-size:clamp(32px,3.8vw,52px);line-height:1.1}
.inrcy-site[data-art-version] .inrcy-project-section[data-layout]>p{max-width:65ch;margin:26px 0 0;font-size:16px;line-height:1.9;opacity:1}
.inrcy-site[data-art-version] .inrcy-project-section ul{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:26px;margin-top:36px;border:0}
.inrcy-site[data-art-version] .inrcy-project-section li{padding:24px 0;margin:0;border:0;border-top:1px solid var(--site-rule);border-radius:0;background:transparent;font-size:16px}
.inrcy-site[data-art-version] .inrcy-project-section li:before{display:none}
.inrcy-site[data-art-version][data-grid="stacked"] .inrcy-project-section ul{grid-template-columns:1fr;gap:0;max-width:760px}
.inrcy-site[data-art-version][data-grid="asymmetric"] .inrcy-project-section:nth-of-type(3n+2){width:86%;margin-left:auto}
.inrcy-site[data-art-version][data-grid="asymmetric"] .inrcy-project-section ul{grid-template-columns:1.35fr 1fr 1fr}
.inrcy-site[data-art-version] .inrcy-project-section[data-layout="statement"]{padding-block:42px;border-block:1px solid var(--site-rule)}
.inrcy-site[data-art-version] .inrcy-project-section[data-layout="statement"] h2{font-size:clamp(36px,4.8vw,68px);max-width:20ch}
.inrcy-site[data-art-version] .inrcy-project-section[data-layout="statement"]>p{margin-left:auto;max-width:56ch}
.inrcy-site[data-art-version] .inrcy-project-section[data-layout="split"]{display:grid;grid-template-columns:.85fr 1.15fr;gap:18px 10%;align-items:start}
.inrcy-site[data-art-version] .inrcy-project-section[data-layout="split"]>p{margin:0;max-width:none}
.inrcy-site[data-art-version] .inrcy-project-section[data-layout="split"]>ul{grid-column:1/-1}
.inrcy-site[data-art-version] .inrcy-project-section[data-layout="split"]>.inrcy-site-cta{grid-column:2;justify-self:start}
.inrcy-site[data-art-version][data-rhythm="alternating"] .inrcy-project-section[data-layout="split"]:nth-of-type(even)>h2{grid-column:2;grid-row:1}
.inrcy-site[data-art-version][data-rhythm="alternating"] .inrcy-project-section[data-layout="split"]:nth-of-type(even)>p{grid-column:1;grid-row:1}
.inrcy-site[data-art-version] .inrcy-project-section[data-layout="cards"]>ul{gap:18px}
.inrcy-site[data-art-version] .inrcy-project-section[data-layout="cards"] li{padding:28px;border:1px solid var(--site-rule);background:var(--site-surface);color:var(--site-card-text);border-radius:14px;min-height:130px}
.inrcy-site[data-art-version] .inrcy-project-section[data-layout="steps"]>ul{display:flex;flex-direction:column;max-width:760px;margin-left:auto;gap:0;border-left:1px solid var(--site-rule)}
.inrcy-site[data-art-version] .inrcy-project-section[data-layout="steps"] li{position:relative;padding:22px 0 22px 35px;border:0}
.inrcy-site[data-art-version] .inrcy-project-section[data-layout="steps"] li:before{content:"";display:block;position:absolute;left:-5px;top:31px;width:9px;height:9px;margin:0;border:0;border-radius:50%;background:var(--site-accent);transform:none;opacity:1}
.inrcy-site[data-art-version] .inrcy-project-section[data-layout="inset"]{padding:clamp(32px,5vw,68px);background:var(--site-accent);color:var(--site-button-text);border-radius:18px}
.inrcy-site[data-art-version] .inrcy-project-section[data-layout="inset"]>p{max-width:52ch}
.inrcy-site[data-art-version] .inrcy-project-section[data-layout="inset"] .inrcy-site-cta{border:1px solid currentColor;background:transparent;color:inherit!important;box-shadow:none}
.inrcy-site[data-art-version][data-rhythm="progressive"] .inrcy-project-section:nth-of-type(3n+2){padding-top:32px}
.inrcy-site[data-art-version][data-detail="outline"] .inrcy-site-mark{background:transparent;color:var(--site-text);border:1px solid var(--site-rule);border-radius:0}
.inrcy-site[data-art-version][data-detail="line"] .inrcy-site-kicker:before{width:40px;height:1px;background:var(--site-text)}
.inrcy-site[data-art-version][data-detail="minimal"] .inrcy-site-kicker:before{display:none}
.inrcy-site[data-art-version][data-art-concept="graphic"] .inrcy-site-cta{border-radius:0;padding:16px 25px;box-shadow:none}
.inrcy-site[data-art-version][data-art-concept="graphic"] .inrcy-site-header{border-bottom:2px solid var(--site-text)}
.inrcy-site[data-art-version][data-art-concept="graphic"] .inrcy-project-section[data-layout="cards"] li{border-radius:0;border-top:3px solid var(--site-accent)}
.inrcy-site[data-art-version] .inrcy-site-gallery{grid-template-columns:1.2fr 1fr;gap:22px}
.inrcy-site[data-art-version] .inrcy-site-gallery>figure{aspect-ratio:4/3;max-height:520px}
.inrcy-site[data-art-version] .inrcy-site-gallery>figure:first-child:last-child{aspect-ratio:2.2;max-height:480px}
.inrcy-site[data-art-version] .inrcy-site-video{max-width:960px;width:100%;margin-inline:auto}
.inrcy-site[data-art-version] .inrcy-site-video video{max-height:480px;aspect-ratio:16/9;object-fit:contain}
@media(min-width:1450px){.inrcy-site[data-art-version] .inrcy-site-header,.inrcy-site[data-art-version] .inrcy-site-footer,.inrcy-site[data-art-version] main{width:min(1360px,calc(100% - 112px))}}
@media(max-width:1000px){.inrcy-site[data-art-version]{--art-gap:64px}.inrcy-site[data-art-version][data-page="home"][data-hero-layout="fullbleed"] .inrcy-site-intro{min-height:600px;padding:26px}.inrcy-site[data-art-version][data-page="home"][data-hero-layout="fullbleed"] .inrcy-site-intro-copy{width:70%;padding:28px}.inrcy-site[data-art-version] .inrcy-site-intro h1{font-size:clamp(40px,6vw,66px)}}
@media(max-width:700px){
 .inrcy-site[data-art-version]{--art-gap:52px}
 .inrcy-site[data-art-version] .inrcy-site-header{gap:18px;padding-block:22px}
 .inrcy-site[data-art-version][data-page="home"][data-hero-layout] .inrcy-site-intro{display:flex;flex-direction:column;align-items:stretch;gap:30px;padding-block:44px 52px}
 .inrcy-site[data-art-version][data-page="home"][data-hero-layout] .inrcy-site-intro h1{font-size:clamp(38px,10.4vw,61px);max-width:15ch}
 .inrcy-site[data-art-version][data-page="home"][data-hero-layout] .inrcy-site-intro-copy{width:100%;max-width:none;margin:0;text-align:left}
 .inrcy-site[data-art-version][data-page="home"][data-hero-layout] .inrcy-site-art{position:relative;inset:auto;width:100%;height:auto;max-height:410px;aspect-ratio:5/4;margin:0}
 .inrcy-site[data-art-version][data-page="home"][data-hero-layout="editorial"] .inrcy-site-art{width:82%;align-self:flex-end;aspect-ratio:1/1}
 .inrcy-site[data-art-version][data-page="home"][data-hero-layout="fullbleed"] .inrcy-site-intro{min-height:0;margin-block:24px 54px;padding:0;background:transparent;overflow:visible;border-radius:0;gap:0}
 .inrcy-site[data-art-version][data-page="home"][data-hero-layout="fullbleed"] .inrcy-site-art{order:-1;position:relative;z-index:0;aspect-ratio:4/3;border-radius:18px}
 .inrcy-site[data-art-version][data-page="home"][data-hero-layout="fullbleed"] .inrcy-site-intro-copy{width:calc(100% - 24px);margin:-28px auto 0;padding:26px 18px 0;border-radius:12px 12px 0 0}
 .inrcy-site[data-art-version] .inrcy-project-section[data-layout],.inrcy-site[data-art-version][data-grid="asymmetric"] .inrcy-project-section:nth-of-type(3n+2){display:block;width:100%;margin-inline:0;padding:0}
 .inrcy-site[data-art-version] .inrcy-project-section[data-layout] h2{font-size:clamp(30px,8.3vw,42px);max-width:20ch}
 .inrcy-site[data-art-version] .inrcy-project-section[data-layout]>p,.inrcy-site[data-art-version] .inrcy-project-section[data-layout="split"]>p{margin:20px 0 0;font-size:15px;line-height:1.9}
 .inrcy-site[data-art-version] .inrcy-project-section[data-layout="statement"]{padding-block:30px}
 .inrcy-site[data-art-version] .inrcy-project-section[data-layout="statement"] h2{font-size:clamp(34px,9vw,48px)}
 .inrcy-site[data-art-version] .inrcy-project-section ul,.inrcy-site[data-art-version][data-grid] .inrcy-project-section ul{grid-template-columns:1fr;gap:12px}
 .inrcy-site[data-art-version] .inrcy-project-section[data-layout="cards"] li{min-height:0;padding:22px}
 .inrcy-site[data-art-version] .inrcy-project-section[data-layout="inset"]{padding:32px 24px;border-radius:14px}
 .inrcy-site[data-art-version] .inrcy-project-section[data-layout="steps"]>ul{margin-left:5px}
 .inrcy-site[data-art-version] .inrcy-site-gallery{grid-template-columns:1fr;gap:18px}
 .inrcy-site[data-art-version] .inrcy-site-gallery>figure:first-child:last-child{aspect-ratio:4/3}
 .inrcy-site[data-art-version] .inrcy-site-video video{max-height:300px}
}
@media(prefers-reduced-motion:reduce){.inrcy-site[data-art-version] *{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
`;
export const SITE_STATIC_CSS = SITE_STATIC_BASE_CSS + SITE_STATIC_MEDIA_CSS + SITE_STATIC_ART_CSS;
