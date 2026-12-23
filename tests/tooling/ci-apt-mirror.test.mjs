import assert from 'node:assert/strict';
import test from 'node:test';
import {
  configureCiApt, probeUbuntuCiMirror, selectUbuntuCiMirror, ubuntuCiAptConfiguration, ubuntuCiSources,
  UBUNTU_CI_MIRRORS, UBUNTU_CI_PROBE_BYTES, UBUNTU_CI_PROBE_TIMEOUT_MS, UBUNTU_CI_UPDATE_TIMEOUT_SECONDS,
} from '../../scripts/configure-ci-apt.mjs';

const sample = elapsedMs => ({ bytes: UBUNTU_CI_PROBE_BYTES, elapsedMs });

test('CI probes every whitelisted mirror concurrently and selects the fastest real sample, not the first reachable', async () => {
  const probes = [];
  const release = [];
  const selection = selectUbuntuCiMirror((mirror, { signal }) => {
    probes.push(mirror); assert.equal(signal.aborted, false);
    return new Promise(resolve => release.push(resolve));
  });
  assert.deepEqual(probes, UBUNTU_CI_MIRRORS, 'all downloads must start before waiting for one mirror');
  release[0](sample(12_000)); // Reachable metadata, bad transfer speed.
  release[2](sample(700));
  release[1](sample(1_200));
  assert.equal(await selection, UBUNTU_CI_MIRRORS[2]);
});

test('GitHub Linux prefers a healthy package mirror but keeps Azure as a signed fallback', async () => {
  const [archive, azure, kernel] = UBUNTU_CI_MIRRORS;
  for (const [durations, expected] of [
    [[850, 130, 910], archive],
    [[920, 120, 650], kernel],
    [[null, 120, null], azure],
  ]) {
    const probes = [];
    const commands = [];
    await configureCiApt({
      platform: 'linux', githubActions: 'true', log() {},
      readSource: () => 'URIs: https://archive.ubuntu.com/ubuntu\nSigned-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg\n',
      chooseMirror: (_, mirrors, options) => selectUbuntuCiMirror(async mirror => {
        probes.push(mirror);
        const duration = durations[UBUNTU_CI_MIRRORS.indexOf(mirror)];
        if (duration === null) throw new Error('unavailable');
        return sample(duration);
      }, mirrors, options),
      runCommand: (...args) => commands.push(args),
    });
    assert.deepEqual(probes, UBUNTU_CI_MIRRORS);
    assert.equal(commands[0][1].split('\n')[0], 'URIs: ' + expected);
  }
});

test('CI skips failed or insignificant downloads and never accepts a boolean reachability probe', async () => {
  assert.equal(await selectUbuntuCiMirror(async mirror => {
    if (mirror === UBUNTU_CI_MIRRORS[0]) throw new Error('DNS resolution failed');
    return mirror === UBUNTU_CI_MIRRORS[1] ? { bytes: 64, elapsedMs: 1 } : sample(2_000);
  }), UBUNTU_CI_MIRRORS[2]);
  for (const invalid of [false, true, sample(NaN), sample(Infinity), sample(-1)]) {
    await assert.rejects(selectUbuntuCiMirror(async () => invalid), /No Ubuntu mirror/);
  }
  await assert.rejects(selectUbuntuCiMirror(async () => sample(1), ['https://unreviewed.invalid/ubuntu']), /Unreviewed/);
});

test('CI retains a completed fast sample and aborts a stuck mirror at a shared deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const signals = [];
  const selection = selectUbuntuCiMirror(async (mirror, { signal }) => {
    signals.push(signal);
    if (mirror === UBUNTU_CI_MIRRORS[0]) return sample(1_000);
    return new Promise(() => {}); // Even a broken probe ignoring abort cannot hold selection forever.
  });
  await Promise.resolve();
  t.mock.timers.tick(UBUNTU_CI_PROBE_TIMEOUT_MS);
  assert.equal(await selection, UBUNTU_CI_MIRRORS[0]);
  assert.ok(signals.every(signal => signal.aborted));
  assert.ok(UBUNTU_CI_PROBE_TIMEOUT_MS <= 20_000);
});

test('CI refuses all failed or stuck mirrors within the same bounded deadline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const selection = selectUbuntuCiMirror(async () => new Promise(() => {}));
  const rejection = assert.rejects(selection, /No Ubuntu mirror/);
  t.mock.timers.tick(UBUNTU_CI_PROBE_TIMEOUT_MS);
  await rejection;
});

function downloadFixture({ rejected = '', unsigned = '', shortIndex = false, invalidIndex = false, rangeIgnored = false, failStream = false } = {}) {
  const requests = [];
  const payload = new Uint8Array(shortIndex ? 1_024 : UBUNTU_CI_PROBE_BYTES + 65_536);
  payload.set(invalidIndex ? [60, 104, 116, 109, 108, 62] : [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]);
  const metadata = new TextEncoder().encode('-----BEGIN PGP SIGNED MESSAGE-----\nHash: SHA512\n\n' + 'x'.repeat(100_000));
  const fetchImpl = async (url, init) => {
    const index = url.endsWith('Packages.xz');
    const bytes = index ? payload : url.includes(unsigned || '!never!') ? new TextEncoder().encode('<html>not signed</html>') : metadata;
    const request = { url, init, reads: 0, delivered: 0, cancelled: 0 };
    requests.push(request);
    return {
      status: url.includes(rejected || '!never!') ? 503 : rangeIgnored ? 200 : 206,
      body: { getReader() {
        return {
          async read() {
            request.reads++;
            if (index && failStream) throw new Error('download interrupted');
            if (request.delivered === bytes.length) return { done: true };
            const end = Math.min(request.delivered + 65_536, bytes.length);
            const value = bytes.subarray(request.delivered, end);
            request.delivered = end;
            return { done: false, value };
          },
          async cancel() { request.cancelled++; },
        };
      } },
    };
  };
  const clock = [100, 175];
  return { requests, fetchImpl, now: () => clock.shift() };
}

test('a mirror probe checks both signed metadata prefixes and downloads a meaningful XZ sample', async () => {
  const h = downloadFixture();
  const result = await probeUbuntuCiMirror(UBUNTU_CI_MIRRORS[0], { signal: new AbortController().signal, ...h });
  assert.deepEqual(result, sample(75));
  assert.equal(h.requests.length, 3);
  assert.ok(h.requests.some(request => request.url.endsWith('/dists/noble/InRelease')));
  assert.ok(h.requests.some(request => request.url.endsWith('/dists/noble-security/InRelease')));
  const index = h.requests.find(request => request.url.endsWith('/dists/noble/main/binary-amd64/Packages.xz'));
  assert.equal(index.init.headers.Range, `bytes=0-${UBUNTU_CI_PROBE_BYTES - 1}`);
  assert.equal(index.init.headers['Accept-Encoding'], 'identity');
  assert.equal(index.delivered, UBUNTU_CI_PROBE_BYTES);
  assert.equal(index.reads, 4);
  assert.ok(h.requests.every(request => request.init.method !== 'HEAD'));
  assert.ok(h.requests.every(request => request.cancelled === 1 && request.init.signal.aborted));
});

test('a server ignoring Range cannot make the probe drain its entire package index', async () => {
  const h = downloadFixture({ rangeIgnored: true });
  assert.deepEqual(await probeUbuntuCiMirror(UBUNTU_CI_MIRRORS[1], { signal: new AbortController().signal, ...h }), sample(75));
  const index = h.requests.find(request => request.url.endsWith('Packages.xz'));
  assert.equal(index.delivered, UBUNTU_CI_PROBE_BYTES);
  assert.equal(index.cancelled, 1);
  assert.equal(index.init.signal.aborted, true);
});

test('a fast response cannot win with missing release/security metadata, unsigned metadata, a refusal or a bad package stream', async () => {
  for (const scenario of [
    { rejected: '/noble/InRelease' }, { rejected: '/noble-security/InRelease' },
    { unsigned: '/noble/InRelease' }, { unsigned: '/noble-security/InRelease' },
    { rejected: 'Packages.xz' }, { shortIndex: true }, { invalidIndex: true }, { failStream: true },
  ]) {
    const h = downloadFixture(scenario);
    await assert.rejects(probeUbuntuCiMirror(UBUNTU_CI_MIRRORS[0], { signal: new AbortController().signal, ...h }));
    assert.ok(h.requests.every(request => request.init.signal.aborted));
  }
  const fastRejected = downloadFixture({ rejected: '/noble-security/InRelease' });
  assert.equal(await selectUbuntuCiMirror(async (mirror, { signal }) => mirror === UBUNTU_CI_MIRRORS[0]
    ? probeUbuntuCiMirror(mirror, { signal, ...fastRejected }) : sample(mirror === UBUNTU_CI_MIRRORS[1] ? 500 : 900)), UBUNTU_CI_MIRRORS[1]);
});

test('CI browser setup reads only the signed Ubuntu source list', () => {
  const configuration = ubuntuCiAptConfiguration();
  assert.match(configuration, /^Dir::Etc::sourcelist "\/etc\/apt\/sources\.list\.d\/ubuntu\.sources";$/m);
  assert.match(configuration, /^Dir::Etc::sourceparts "-";$/m);
});

test('CI skips package translations and leaves time for mirror probes in the three-minute step', () => {
  const configuration = ubuntuCiAptConfiguration();
  assert.match(configuration, /^Acquire::Languages "none";$/m);
  assert.match(configuration, /^Acquire::Retries "1";$/m);
  assert.equal(UBUNTU_CI_UPDATE_TIMEOUT_SECONDS, 150);
  assert.ok(UBUNTU_CI_PROBE_TIMEOUT_MS + UBUNTU_CI_UPDATE_TIMEOUT_SECONDS * 1_000 <= 170_000);
});

test('CI replaces only Ubuntu URIs and retains suites, components and the signing key', () => {
  const source = 'Types: deb\nURIs: mirror+file:/etc/apt/apt-mirrors.txt\nSuites: noble noble-updates noble-backports\nComponents: main restricted universe multiverse\nSigned-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg\n\nTypes: deb\nURIs: http://security.ubuntu.com/ubuntu\nSuites: noble-security\nComponents: main\nSigned-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg\n';
  const result = ubuntuCiSources(source, UBUNTU_CI_MIRRORS[2]);
  assert.deepEqual(result.split('\n').filter(line => !line.startsWith('URIs:')), source.split('\n').filter(line => !line.startsWith('URIs:')));
  assert.equal(result.split('\n').filter(line => line === `URIs: ${UBUNTU_CI_MIRRORS[2]}`).length, 2);
  assert.throws(() => ubuntuCiSources(source, 'https://unreviewed.invalid/ubuntu'), /Unreviewed/);
  assert.throws(() => ubuntuCiSources(source.replaceAll('Signed-By:', 'Missing-Key:'), UBUNTU_CI_MIRRORS[0]), /signed Ubuntu/);
});

test('APT preparation executes no filesystem, network or system command outside GitHub Linux', async () => {
  // Undefined intentionally inherits the process environment. Use explicit
  // missing/false values so this negative fixture also holds inside CI itself.
  for (const [platform, githubActions] of [['win32', 'true'], ['darwin', 'true'], ['linux', null], ['linux', ''], ['linux', 'false']]) {
    let operations = 0;
    const forbidden = () => { operations++; throw new Error('must never be called'); };
    await assert.rejects(configureCiApt({ platform, githubActions, readSource: forbidden, chooseMirror: forbidden, runCommand: forbidden, log: forbidden }), /GitHub Actions Linux/);
    assert.equal(operations, 0);
  }
});

test('GitHub Linux preserves authenticated apt update and its hard timeout after measured selection', async () => {
  const commands = [];
  const source = 'Types: deb\nURIs: https://archive.ubuntu.com/ubuntu\nSuites: noble noble-security\nComponents: main\nSigned-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg\n';
  await configureCiApt({ platform: 'linux', githubActions: 'true', readSource: () => source,
    chooseMirror: async () => UBUNTU_CI_MIRRORS[1], runCommand: (...args) => commands.push(args), log() {} });
  assert.equal(commands.length, 3);
  assert.deepEqual(commands[0], [['tee', '/etc/apt/sources.list.d/ubuntu.sources'], ubuntuCiSources(source, UBUNTU_CI_MIRRORS[1])]);
  assert.deepEqual(commands[1], [['tee', '/etc/apt/apt.conf.d/zzzz-ci-network'], ubuntuCiAptConfiguration()]);
  assert.deepEqual(commands[2], [['timeout', '150s', 'apt-get', '-o', 'APT::Update::Error-Mode=any', 'update']]);
  assert.doesNotMatch(JSON.stringify(commands), /allow-unauthenticated|AllowInsecure|Trusted=yes|trusted=yes/);
});
