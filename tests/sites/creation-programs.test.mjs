import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runtime } from './generation-pipeline.fixture.mjs';

const { load } = runtime();
const { siteCreationProgram, parseSiteProgramReference, SITE_PROGRAM_IDS } = load('lib/sites/siteCreationPrograms.ts');
const { planSitePagesForCount } = load('lib/sites/sitePagePlanning.ts');
const { SITE_ART_V2_LAYOUTS, SITE_ART_V2_MEDIA, SITE_ART_V2_DENSITY } = load('lib/sites/siteArtDirection.ts');
const labels = JSON.parse(readFileSync(new URL('../../messages/fr-FR/dashboard.json', import.meta.url), 'utf8')).siteWorkspace;

test('all six programs have distinct home structures and visual rhythms, page missions and bounded real renderer slots', () => {
  const structures = new Set(), rhythms = new Set();
  for (let count = 3; count <= 8; count++) {
    const program = siteCreationProgram(count);
    assert.equal(program.id, SITE_PROGRAM_IDS[count - 3]);
    assert.equal(program.pageCount, count);
    if (count % 2) assert.equal(program.name, labels['siteProgramName' + count]);
    else assert.equal(siteCreationProgram(count,2).name, labels['siteProgramName' + count]);
    assert.deepEqual(program.pages.map(page => page.id), planSitePagesForCount(count).pageIds);
    assert.equal(new Set(program.pages.map(page => page.mission)).size, count);
    assert.equal(new Set(program.pages.map(page => page.framing)).size, count);

    structures.add(program.pages[0].blocks.map(block => block.type + '-' + block.layout).join(':'));
    rhythms.add(program.hero + ':' + program.rhythm);
    for (const page of program.pages) {
      assert.ok(page.blocks.length >= 2 && page.blocks.length <= 6);
      assert.equal(page.blocks.filter(block => block.type === 'hero').length, page.id === 'home' ? 1 : 0);
      for (const block of page.blocks) {
        assert.ok(SITE_ART_V2_LAYOUTS.includes(block.layout));
        assert.ok(SITE_ART_V2_MEDIA.includes(block.media));
        assert.ok(SITE_ART_V2_DENSITY.includes(block.density));
        assert.ok(block.purpose.length > 10 && block.purpose.length <= 220);
      }
    }
  }
  assert.equal(structures.size, 6);
  assert.equal(rhythms.size, 6);
  assert.equal(siteCreationProgram(7).pages.find(page => page.id === 'faq').blocks.length, 3);
  assert.equal(siteCreationProgram(8).pages.find(page => page.id === 'faq').blocks.length, 4);
});

test('references require the original version and exact canonical pages, and callers cannot mutate the recipes', () => {
  for (let count = 3; count <= 8; count++) {
    const program = siteCreationProgram(count);
    const ids = program.pages.map(page => page.id);
    const reference = { version: 1, id: program.id };
    assert.deepEqual(parseSiteProgramReference(reference, ids), reference);
    assert.deepEqual(parseSiteProgramReference({ ...reference, version: 2 }, ids), count===8 ? { ...reference, version:2 } : null);
    assert.equal(parseSiteProgramReference({ ...reference, extra: 'x' }, ids), null);
    assert.equal(parseSiteProgramReference(reference, ids.toReversed()), null);
    program.pages[0].blocks.length = 0;
    assert.ok(siteCreationProgram(count).pages[0].blocks.length > 0);
  }
  for (const size of [-1, 0, 2, 9, 3.5, NaN, '3']) assert.equal(siteCreationProgram(size), null);
});
