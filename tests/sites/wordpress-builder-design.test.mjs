import assert from 'node:assert/strict';
import test from 'node:test';
import {modules, require} from './page-selection.fixture.mjs';

const load = modules();
const {chromium, webkit} = require('@playwright/test');
const {designCss, palettes, builderCss, themeCss} = load('lib/sites/wordpressDesign.ts');
const {sanitizeWordPressPreview} = load('lib/sites/wordpressPreviewDocument.ts');
const design = palettes[1];
const css = designCss(design, 2);

// Representative public wrappers, not the builders' internal storage formats.
// The inner section deliberately repeats the outer class to catch broad padding.
const fixtures = [
  ['Divi', 'et_builder_inner_content', 'et_pb_section', 'et_pb_button', 'et_pb_image'],
  ['Beaver', 'fl-builder-content / fl-row', 'fl-row-content-wrap', 'fl-button', '', 'fl-photo-img'],
  ['WPBakery', 'wpb-content-wrapper', 'vc_row', 'vc_btn3', 'wpb_single_image'],
  ['Avada', 'post-content', 'fusion-fullwidth', 'fusion-button', 'fusion-imageframe'],
  ['Bricks', '#brx-content', 'brxe-section', 'brxe-button', '', 'brxe-image'],
  ['Astra', 'ast-article-single / entry-content', 'wp-block-uagb-container', 'ast-button', 'wp-block-uagb-image'],
  ['Kadence', 'entry-content single-content / wp-block-kadence-rowlayout', 'kt-row-column-wrap', 'kb-button', 'wp-block-kadence-image'],
  ['GeneratePress', 'inside-article / entry-content', 'gb-container', 'gb-button', 'gb-block-image'],
  ['Oxygen', 'ct-section', 'ct-section-inner-wrap', 'ct-link-button', '', 'ct-image'],
  ['Brizy', 'brz-root / brz-section', 'brz-section__content', 'brz-btn', '', 'brz-img'],
  ['Breakdance', 'breakdance / bde-section', 'section-container', 'button-atom', 'bde-image'],
  ['Themify', 'themify_builder_content', 'module_row', 'builder_button', 'module-image'],
  ['Flatsome', 'wp-theme-flatsome / entry-content', 'section', 'button', 'img-inner'],
  ['Blocksy', 'wp-theme-blocksy / ct-container / entry-content', '', 'ct-button', 'ct-featured-image'],
  ['OceanWP', 'wp-theme-oceanwp / entry-content', '', 'wp-block-button__link', 'wp-block-image'],
  ['Neve', 'nv-content-wrap', '', 'wp-block-button__link', 'nv-post-thumbnail'],
  ['Storefront', 'wp-theme-storefront / entry-content', '', 'button', 'wp-block-image'],
  ['Twenty Twenty', 'wp-theme-twentytwenty / post-inner / entry-content', '', 'wp-block-button__link', 'featured-media'],
  ['Gutenberg', 'wp-block-post-content', 'wp-block-group', 'wp-block-button__link', 'wp-block-image'],
];

function markup([name, path, row, button, frame, image = '']) {
  const content = `<section class="${row}" data-builder="${name}">
    <h1>Notre atelier</h1><p>Une présentation locale</p>
    <p class="${name==='Breakdance'?'bde-button':''}"><a class="${button}" href="/contact">Découvrir</a></p>
    <figure class="${frame}"><img width="80" height="40" alt="Atelier" class="${image}"></figure>
    <section class="${row} nested">Deuxième niveau</section>
  </section>`;
  return path.split(' / ').reduceRight((html, root) =>
    `<div ${root.startsWith('#')?'id':'class'}="${root.replace(/^#/u,'')}">${html}</div>`,content);
}
const original = `<!DOCTYPE html><html lang="fr"><head><style>
  body{margin:0}h1{font-size:22px}a{display:inline-block}p{color:#444}
  .nested{padding-block:7px}.et_pb_bg_layout_dark,.fl-row-bg-photo,.vc_row-has-fill,.has-background{background:#123456}
  .cover,.cover h2,.cover p{color:#fedcba}.cover h2{font-size:19px}
  .cover a,.purchase,.menu{color:#265432;background-color:#f6eeff;padding:3px}
</style></head><body>${fixtures.map(markup).join('')}
  <main class="entry-content"><div class="et_builder_inner_content">
    ${['et_pb_bg_layout_dark','fl-row-bg-photo','vc_row-has-fill','has-background',''].map(marker=>
      `<section class="cover et_pb_section ${marker}" ${marker?'':'style="background-color:#123456"'}>
        <h2>Sur une image</h2><p>Légende</p><a class="et_pb_button">Contact</a></section>`).join('')}
    <nav><a class="menu et_pb_button">Menu</a></nav>
    <div class="woocommerce"><a class="purchase et_pb_button">Commander</a></div>
    <form><button type="submit" class="wp-element-button">Valider</button></form>
  </div></main></body></html>`;
const preview = sanitizeWordPressPreview(original,'https://atelier.example/').html;
const styled = (source, rules) => source.replace('</head>',`<style id="inrcy-design-inline-css">${rules}</style></head>`);

test('only renderer 2 opts into the extended public selectors, using the same closed palette', () => {
  assert.equal(designCss(design),designCss(design,1));
  assert.doesNotMatch(themeCss,/et_pb_button|brxe-section|fl-row-content-wrap/);
  assert.match(builderCss,/et_pb_button/);
  assert.doesNotMatch(css,/%%|@import|url\(/);
  assert.equal(designCss({...design,ink:'red!important'},2),'');
});

async function measurements(page) {
  return page.evaluate(()=>({
    rows:[...document.querySelectorAll('[data-builder]')].map(section=>{
      const style=selector=>getComputedStyle(section.querySelector(selector));
      return {
        name:section.getAttribute('data-builder'),size:parseFloat(style('h1').fontSize),ink:style('h1').color,
        action:style('a').backgroundColor,label:style('a').color,radius:style('img').borderTopLeftRadius,
        spacing:parseFloat(getComputedStyle(section).paddingTop),nested:style('.nested').paddingTop,
      };
    }),
    protected:[...document.querySelectorAll('.cover,.cover h2,.cover p,.cover a,.purchase,.menu')].map(element=>{
      const style=getComputedStyle(element);
      return [style.backgroundColor,style.color,style.fontSize,style.paddingTop];
    }),
    overflow:document.documentElement.scrollWidth-innerWidth,
  }));
}

for (const engine of [chromium,webkit]) test(engine.name()+' renders the same protected, responsive page/site styles in public and sanitized markup',async()=>{
  const browser=await engine.launch({headless:true});
  try {
    const page=await browser.newPage();
    await page.route('**/*',route=>route.abort());
    await page.setContent(original);
    const baseline=await measurements(page);
    const submit=page.getByRole('button',{name:'Valider'});
    const submitStyle=()=>submit.evaluate(el=>[getComputedStyle(el).backgroundColor,getComputedStyle(el).padding,el.offsetHeight]);
    const ordinarySubmit=await submitStyle();
    await page.setContent(styled(original,designCss(design,1)));
    assert.equal((await measurements(page)).rows[0].spacing,0);
    for (const width of [1280,375]) {
      await page.setViewportSize({width,height:800});
      await page.setContent(styled(original,css));
      const publicResult=await measurements(page);
      assert.deepEqual(await submitStyle(),ordinarySubmit);
      assert.deepEqual(publicResult.protected,baseline.protected);
      assert.equal(publicResult.overflow,0);
      assert.equal(publicResult.rows.length,fixtures.length);
      for (const row of publicResult.rows) {
        const label=`${row.name} at ${width}px`;
        assert.ok(Math.abs(row.spacing-(width>767?40:25.6))<0.2,label+' spacing '+row.spacing);
        assert.equal(row.nested,'7px',label+' nested padding');
        assert.ok(Math.abs(row.size-(width>767?60.16:30))<0.2,label+' heading '+row.size);
        assert.equal(row.ink,'rgb(18, 30, 64)',label+' heading color');
        assert.equal(row.action,'rgb(53, 70, 186)',label+' button');
        assert.equal(row.label,'rgb(247, 249, 255)',label+' label');
        assert.equal(row.radius,'28px',label+' image');
      }
      await page.setContent(styled(preview,css));
      assert.deepEqual(await measurements(page),publicResult);
    }
    for (const attrs of ['class="woocommerce-checkout"','style="background:#effbea"']) {
      const special=original.replace('<body>',`<body ${attrs}>`);
      await page.setContent(special);
      const untouched=await measurements(page);
      await page.setContent(styled(special,css));
      assert.deepEqual(await measurements(page),untouched);
    }
  } finally {await browser.close();}
});
