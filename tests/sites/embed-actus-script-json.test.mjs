import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { modules } from './static-renderer.fixture.mjs';

const render = modules({
 '@/lib/boosterFormatting': { renderBoosterSiteContentHtml: () => { throw Error('NO_ARTICLE_IN_THIS_FIXTURE'); } },
 '@/lib/boosterArticleCallCta': {}, '@/lib/embedActusMedia': {}, '@/lib/imageInteractions': {},
})('app/embed/actus/_lib/render.ts').renderEmbedHtml;
const options = { title: 'Actualités', articles: [], layout: 'carousel', font: 'site', theme: 'custom', accent: '#264c44' };
const script = html => { const match = html.match(/<script>([\s\S]*?)<\/script>/u); assert.ok(match); return match[1]; };
const embedLiteral = code => { const match = code.match(/var EMBED_ID=(.*?);var root=/u); assert.ok(match); return match[1]; };

test('the actual widget renderer escapes a closing script before HTML parsing while preserving its exact data value', () => {
 const frameId = '</script><script>window.__INRCY_TEST_MARKER__=1</script>';
 const html = render({ ...options, frameId }), code = script(html), literal = embedLiteral(code);
 assert.equal((html.match(/<script>/gu) ?? []).length, 1);
 assert.doesNotMatch(html, /<script>window\.__INRCY_TEST_MARKER__/u);
 assert.ok(literal.includes('\\u003c/script\\u003e'));
 assert.equal(JSON.parse(literal), frameId);
 assert.doesNotThrow(() => new Function(code), 'parse the genuine inline widget code without executing it');
});

test('quotes, HTML delimiters and Unicode line separators remain inert data in the genuine inline script', () => {
 for (const frameId of ['quote" and \\ slash', '<>&\u2028\u2029', 'ไทย中文 & " < /script >', '</ScRiPt><!--<script>']) {
  const code = script(render({ ...options, frameId })), literal = embedLiteral(code);
  assert.equal(JSON.parse(literal), frameId);
  assert.doesNotMatch(literal, /[<>&\u2028\u2029]/u);
  assert.doesNotThrow(() => new Function(code));
 }
});

test('existing valid frame identifiers retain the exact parent HTML bytes and active widget behaviour', () => {
 const baseline = {"inrcy-embed":"c15dc0469f7c69b3813fdaf7b75873cac2a42cda0c28e0ea9526d81286842bcd","inrcy-site-news":"96db4cd6d285f643a0d7f662a345d4bd1dad537f088f0f7de790c76b3ec2d623","frame-001":"43204caa9339f9ef97829df909bc3a0b8c707f7a6b7be86b6b20fb1fab27ced3"};
 for (const [frameId, expectedHash] of Object.entries(baseline)) {
  const html = render({ ...options, frameId });
  assert.equal(createHash('sha256').update(html).digest('hex'), expectedHash, frameId);
  assert.match(script(html), /window\.addEventListener\('message'/u);
  assert.match(script(html), /window\.parent\.postMessage/u);
 }
});
