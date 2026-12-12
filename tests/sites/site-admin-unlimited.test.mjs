import test from 'node:test';
import { verifySiteAdminExemption } from './site-admin-unlimited.fixture.mjs';

test('only the verified internal owner may rebuild repeatedly and edit beyond fifty, with durable zero-cost image and journal receipts',()=>verifySiteAdminExemption());
