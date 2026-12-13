import assert from 'node:assert/strict';
import test from 'node:test';
import { modules, require } from './static-renderer.fixture.mjs';

const load = modules();
const { renderSiteReadingBody, renderSiteReadingList } = load('lib/sites/siteReadingLists.ts');
const { staticSiteEscape } = load('lib/sites/siteStaticRendererV1.ts');
const { parse } = require('next/dist/compiled/node-html-parser');
const prose = value => '<p>' + staticSiteEscape(value) + '</p>';

test('only explicit authored terms become a definition list, with escaped copy in original order', () => {
  const fragment = parse(renderSiteReadingList(['À l’ombre : bois <brut>', '中文：样本与光线'], prose));
  assert.deepEqual(fragment.querySelectorAll('dt').map(term => term.text), ['À l’ombre', '中文']);
  assert.deepEqual(fragment.querySelectorAll('dd').map(def => def.text), ['bois <brut>', '样本与光线']);
  assert.equal(fragment.querySelector('brut'), null);
});

test('mixed and short entries keep their order and original punctuation', () => {
  const entries = ['À voir : surface & reflets', 'Conserver le bois <huilé>'];
  const fragment = parse(renderSiteReadingList(entries, prose));
  assert.ok(fragment.querySelector('ul[data-compact]'));
  assert.deepEqual(fragment.querySelectorAll('li').map(li => li.text), entries);
  assert.equal(renderSiteReadingList(['Une seule entrée'], prose), '');
  const long = parse(renderSiteReadingList(['Choisir la finition du bois avec la lumière qui entre en fin de journée.', 'Autre sujet'], prose));
  assert.equal(long.querySelector('[data-compact]'), null);
});

test('historical prose with two runs of bullets keeps its opening, transition and conclusion exactly once', () => {
  const text = 'Le passage.\n• La table\n• Les chaises\n\nLa lumière.\n- La fenêtre\n- Le rideau\nEt le croquis.';
  const fragment = parse(renderSiteReadingBody(text, prose));
  assert.deepEqual(fragment.childNodes.map(node => node.tagName), ['P','UL','P','UL','P']);
  assert.deepEqual(fragment.querySelectorAll('p,li').map(el => el.text), ['Le passage.', 'La table', 'Les chaises', 'La lumière.', 'La fenêtre', 'Le rideau', 'Et le croquis.']);
  for (const plain of ['Un choix : clair, sombre ou naturel.', 'Un dialogue.\n- Vraiment ?\nLa réponse arrive.', 'Le devis\n2026-03-01\n2026-04-01']) {
    assert.equal(renderSiteReadingBody(plain, prose), prose(plain));
  }
});
