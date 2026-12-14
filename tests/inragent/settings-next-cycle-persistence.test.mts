import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { initialInrAgentPublicationMediaMix } from '../../lib/inrAgentPublicationMediaMix.ts';
import {
  INR_AGENT_AUTOMATION_KEYS,
  automationSettingsToDbRow,
  sanitizeInrAgentAutomationSettings,
  sanitizeInrAgentSettings,
  type InrAgentSettings,
} from '../../lib/inrAgentSettings.ts';

const source = readFileSync(new URL('../../app/api/agent/settings/route.ts', import.meta.url), 'utf8');
const ast = ts.createSourceFile('settings-route.ts', source, ts.ScriptTarget.Latest, true);
const names = ['rowToAutomation', 'rowsToSettings'];
const declarations = ast.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text ?? ''));
assert.equal(declarations.length, names.length);
const compiled = ts.transpileModule(declarations.map(node => node.getText(ast)).join('\n'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const rowsToSettings = new Function('INR_AGENT_AUTOMATION_KEYS', 'sanitizeInrAgentAutomationSettings', 'sanitizeInrAgentSettings','initialInrAgentPublicationMediaMix',
  compiled + '\nreturn rowsToSettings;')(
  INR_AGENT_AUTOMATION_KEYS, sanitizeInrAgentAutomationSettings, sanitizeInrAgentSettings, initialInrAgentPublicationMediaMix,
) as (global: object | null, rows: object[], pending: boolean) => InrAgentSettings;

test('only an account with no settings at all starts on an explicit stock-only mix',()=>{
  assert.deepEqual(rowsToSettings(null,[],true).automations.publish.publicationMediaMix,{singleImage:0,carousel3:0,carousel5:0,video8s:0,imageBank:100,librarySingle:0,libraryVideo:0});
  assert.equal(rowsToSettings({global_enabled:false},[],true).automations.publish.publicationMediaMix,undefined);
  assert.equal(rowsToSettings(null,[{automation_key:'publish',metadata:{preferredMediaSource:'image_bank'}}],true).automations.publish.publicationMediaMix,undefined);
});

test('reloading next-cycle settings preserves the requested schedule, ideas and media references', () => {
  const active = sanitizeInrAgentAutomationSettings('publish', {
    enabled: true, frequency: 'twice_weekly',
    metadata: {
      scheduleSlots: [{ dayOfWeek: 1, time: '09:00' }, { dayOfWeek: 4, time: '09:00' }],
      publicationIdeas: ['Previous idea'],
      mediaGenerationReferences: { version: 1, items: [], authorized: false },
    },
  });
  const pending = sanitizeInrAgentAutomationSettings('publish', {
    ...active, dayOfWeek: 2, time: '15:00', preferredMediaSource: 'ai_generation', planningHorizonDays: 30,
    publicationMediaMix: {singleImage:0,carousel3:0,carousel5:10,video8s:0,imageBank:40,librarySingle:40,libraryVideo:10},
    publicationMediaTypes: { singleImage: true, video: true, carousel: true },
    metadata: {
      ...active.metadata,
      scheduleSlots: [{ dayOfWeek: 2, time: '15:00' }, { dayOfWeek: 5, time: '17:00' }],
      publicationIdeas: ['New saved idea'],
      mediaGenerationReferences: { version: 1, authorized: true, items: [{
        id: '11111111-1111-4111-8111-111111111111', name: 'Product', role: 'product', usage: 'required',
      }] },
    },
  });
  const row = automationSettingsToDbRow('account-fixture', 'publish', active);
  const effectiveAt = '2099-12-31T00:00:00.000Z';
  Object.assign(row.metadata, { pendingEditorialSettings: pending, editorialSettingsEffectiveAt: effectiveAt });
  const visible = rowsToSettings({ global_enabled: true }, [row], true).automations.publish;
  assert.equal(visible.time, '15:00');
  assert.equal(visible.planningHorizonDays, 30);
  assert.equal(visible.preferredMediaSource, 'ai_generation');
  assert.deepEqual(visible.publicationMediaTypes, pending.publicationMediaTypes);
  assert.deepEqual(visible.publicationMediaMix, pending.publicationMediaMix);
  for (const field of ['scheduleSlots', 'publicationIdeas', 'mediaGenerationReferences']) {
    assert.deepEqual(visible.metadata[field], pending.metadata[field]);
  }
  assert.equal(visible.metadata.editorialSettingsEffectiveAt, effectiveAt);
  assert.deepEqual(visible.metadata.pendingEditorialSettings, pending);

  // Execution still reads the active configuration until the selected cutover.
  const executing = rowsToSettings({ global_enabled: true }, [row], false).automations.publish;
  assert.equal(executing.publicationMediaMix, undefined);
  assert.equal(executing.time, '09:00');
  assert.deepEqual(executing.metadata.scheduleSlots, active.metadata.scheduleSlots);
});
