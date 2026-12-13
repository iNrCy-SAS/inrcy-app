import test from 'node:test';
import {verifyPhotoJobs} from './site-photo-jobs.fixture.mjs';
test('one Sites photo job commits its album result and site credit together, preserving the Studio wallet',()=>verifyPhotoJobs());
