import test from 'node:test';
import assert from 'node:assert/strict';
import { modules } from './page-selection.fixture.mjs';

const credentials = { siteUrl: 'https://atelier.example/', username: 'editor', applicationPassword: 'a'.repeat(24) };
const uuid = '10000000-0000-4000-8000-000000000001';
const response = (data, status = 200) => ({ status, data, headers: new Headers() });
const turn = () => new Promise(resolve => setImmediate(resolve));
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }

function fixture() {
  const identity = deferred(), introspection = deferred(), calls = [], sessions=[];
  let nextIdentity;
  const remote={
      SitesRemoteHttpError: class extends Error {}, validatePublicHttpsUrl: input => new URL(input),
      async requestPublicHttpsJson(input, options) {
        const url = new URL(input); calls.push(url.pathname);
        assert.equal(url.origin, 'https://atelier.example');
        assert.ok(options.authorization.startsWith('Basic '));
        assert.equal(options.signal.aborted, false);
        if (url.pathname === '/wp-json/') return response({ namespaces: ['wp/v2'] });
        if (url.pathname.endsWith('/application-passwords/introspect')) return introspection.promise;
        if (url.pathname.endsWith('/users/me')) return nextIdentity ?? identity.promise;
        throw new Error('Unexpected request ' + url.pathname);
      },
  };
  remote.createPublicHttpsJsonSession=()=>{
    const session={closed:false,requestJson:(...args)=>{assert.equal(session.closed,false);return remote.requestPublicHttpsJson(...args);},close(){session.closed=true;}};
    sessions.push(session);return session;
  };
  const load=modules({'@/lib/sites/remoteHttp':remote});
  return { api: load('lib/sites/wordpress.ts'), calls, identity, introspection, sessions, setNextIdentity: value => { nextIdentity = value; } };
}

test('WordPress identity and application-password checks overlap while content stays gated on both', async () => {
  const f = fixture(); let operations = 0;
  const result = f.api.withWordPressRestSession(credentials, {}, async session => {
    operations++; assert.equal(session.capabilities.editPages, true); return 'checked';
  });
  await turn();
  assert.deepEqual(f.calls, ['/wp-json/', '/wp-json/wp/v2/users/me', '/wp-json/wp/v2/users/me/application-passwords/introspect']);
  assert.equal(operations, 0);
  f.identity.resolve(response({ id: 1, capabilities: { edit_pages: true } }));
  await turn(); assert.equal(operations, 0);
  f.introspection.resolve(response({ uuid }));
  assert.equal(await result, 'checked'); assert.equal(operations, 1);
  assert.equal(f.sessions.length,1);assert.equal(f.sessions[0].closed,true);
});

for (const [label, identity, introspection, code] of [
  ['revoked identity', response({}, 401), response({ uuid }), 'WP_AUTH_FAILED'],
  ['invalid application-password proof', response({ id: 1 }), response({ uuid: 'invalid' }), 'WP_APP_PASSWORD_UNVERIFIED'],
  ['revoked application password', response({ id: 1 }), response({}, 401), 'WP_AUTH_FAILED'],
]) test('parallel authentication refuses ' + label + ' before exposing content', async () => {
  const f = fixture(); let operations = 0;
  const result = f.api.withWordPressRestSession(credentials, {}, async () => { operations++; });
  const rejected = assert.rejects(result, { code });
  await turn();
  assert.equal(f.calls.length, 3);
  f.identity.resolve(identity); f.introspection.resolve(introspection);
  await rejected; assert.equal(operations, 0);
  assert.equal(f.sessions.length,1);assert.equal(f.sessions[0].closed,true,'a failed proof always closes its private read transport');
});

test('a later WordPress read refuses revoked identity instead of reusing the previous successful proof', async () => {
  const f = fixture(); f.identity.resolve(response({ id: 1, capabilities: {} })); f.introspection.resolve(response({ uuid }));
  let operations = 0;
  await f.api.withWordPressRestSession(credentials, {}, async () => { operations++; });
  f.setNextIdentity(response({}, 401));
  await assert.rejects(f.api.withWordPressRestSession(credentials, {}, async () => { operations++; }), { code: 'WP_AUTH_FAILED' });
  assert.equal(operations, 1);
  assert.equal(f.calls.filter(path => path.endsWith('/users/me')).length, 2);
  assert.equal(f.calls.filter(path => path.endsWith('/application-passwords/introspect')).length, 2);
  assert.equal(f.sessions.length,2);assert.ok(f.sessions.every(session=>session.closed));
});

test('a callback failure closes the private transport without retrying its GETs',async()=>{
  const f=fixture();f.identity.resolve(response({id:1,capabilities:{}}));f.introspection.resolve(response({uuid}));
  await assert.rejects(f.api.withWordPressRestSession(credentials,{},async()=>{throw Error('fixture failure');}),{code:'WP_NETWORK_UNAVAILABLE'});
  assert.equal(f.sessions.length,1);assert.equal(f.sessions[0].closed,true);assert.equal(f.calls.length,3);
});
