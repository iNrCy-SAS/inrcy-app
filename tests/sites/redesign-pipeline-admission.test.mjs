import test from 'node:test';
import { verifyRedesignAdmission } from './redesign-pipeline-admission.fixture.mjs';

test('pilot and professional pipeline SQL admit only the signed and authorized redesign and preserve recovery and grants',()=>verifyRedesignAdmission());
