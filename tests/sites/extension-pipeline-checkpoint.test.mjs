import test from 'node:test';
import { verifyExtensionCheckpoint } from './extension-pipeline-checkpoint.fixture.mjs';

test('final checkpoints validate the exact authorized extension separately from the model recipe', () => verifyExtensionCheckpoint());
