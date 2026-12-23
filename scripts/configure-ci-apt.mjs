import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const UBUNTU_SOURCES_PATH = '/etc/apt/sources.list.d/ubuntu.sources';

// Leave 30 seconds in the three-minute step for mirror probes and setup.
export const UBUNTU_CI_UPDATE_TIMEOUT_SECONDS = 150;
export const UBUNTU_CI_PROBE_TIMEOUT_MS = 18_000;
export const UBUNTU_CI_PROBE_BYTES = 256 * 1024;

const AZURE_MIRROR = 'https://azure.archive.ubuntu.com/ubuntu';
export const UBUNTU_CI_MIRRORS = [
  'https://archive.ubuntu.com/ubuntu',
  AZURE_MIRROR,
  'https://mirrors.edge.kernel.org/ubuntu',
];

export async function selectUbuntuCiMirror(probe = probeUbuntuCiMirror, mirrors = UBUNTU_CI_MIRRORS, {
  timeoutMs = UBUNTU_CI_PROBE_TIMEOUT_MS, onMeasurement = () => {}, fallbackMirror,
} = {}) {
  if (mirrors.some(mirror => !UBUNTU_CI_MIRRORS.includes(mirror))) throw new Error('Unreviewed Ubuntu mirror');
  const controller = new AbortController();
  const measurements = [];
  let timer;
  const deadline = new Promise(resolveDeadline => {
    timer = setTimeout(() => { controller.abort(); resolveDeadline(); }, Math.min(timeoutMs, UBUNTU_CI_PROBE_TIMEOUT_MS));
  });
  try {
    // Every mirror gets the same real payload, in parallel. A fast HEAD or
    // InRelease response alone says nothing about package-index throughput.
    const probes = mirrors.map(async (mirror, order) => {
      try {
        const sample = await probe(mirror, { signal: controller.signal });
        if (controller.signal.aborted || sample?.bytes !== UBUNTU_CI_PROBE_BYTES ||
            !Number.isFinite(sample.elapsedMs) || sample.elapsedMs < 0) return;
        measurements.push({ mirror, order, ...sample });
        onMeasurement(mirror, sample);
      } catch { /* An unhealthy mirror cannot win the comparison. */ }
    });
    await Promise.race([Promise.all(probes), deadline]);
    measurements.sort((a, b) => a.elapsedMs - b.elapsedMs || a.order - b.order);
    if (measurements.length) {
      const preferred = measurements.find(sample => sample.mirror !== fallbackMirror);
      return (preferred ?? measurements[0]).mirror;
    }
    throw new Error('No Ubuntu mirror supplies signed Noble/security metadata and a usable package-index download within the probe deadline.');
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

export function ubuntuCiSources(source, mirror) {
  if (!UBUNTU_CI_MIRRORS.includes(mirror)) throw new Error('Unreviewed Ubuntu mirror');
  if (!/^URIs:/m.test(source) || !/^Signed-By:\s*\/usr\/share\/keyrings\/ubuntu-archive-keyring\.gpg\s*$/m.test(source)) {
    throw new Error('Expected signed Ubuntu deb822 source configuration');
  }
  // Keep the suites, components, architectures and Ubuntu signing key intact.
  return source.replace(/^URIs:.*$/gm, `URIs: ${mirror}`);
}

export function ubuntuCiAptConfiguration() {
  // Playwright inherits this configuration when installing browser dependencies.
  // Repositories preinstalled by the runner cannot block Ubuntu package updates.
  return [
    `Dir::Etc::sourcelist "${UBUNTU_SOURCES_PATH}";`,
    'Dir::Etc::sourceparts "-";',
    'Acquire::Languages "none";',
    'Acquire::Retries "1";',
    'Acquire::http::Timeout "20";',
    'Acquire::https::Timeout "20";',
    'Acquire::ForceIPv4 "true";',
    '',
  ].join('\n');
}

async function readPrefix(url, bytes, signal, fetchImpl) {
  const controller = new AbortController();
  const requestSignal = AbortSignal.any([signal, controller.signal]);
  let reader;
  try {
    const response = await fetchImpl(url, {
      signal: requestSignal,
      headers: { Range: `bytes=0-${bytes - 1}`, 'Accept-Encoding': 'identity' },
    });
    if ((response.status !== 200 && response.status !== 206) || !response.body) {
      throw new Error('Ubuntu mirror download unavailable');
    }
    reader = response.body.getReader();
    const prefix = new Uint8Array(bytes);
    let received = 0;
    while (received < bytes) {
      const { done, value } = await reader.read();
      if (done) break;
      const retained = Math.min(value.byteLength, bytes - received);
      prefix.set(value.subarray(0, retained), received);
      received += retained;
    }
    return prefix.subarray(0, received);
  } finally {
    // A mirror may ignore Range and send the whole multi-megabyte index.
    // Abort the transport and discard unread chunks after the bounded sample.
    controller.abort();
    if (reader) void reader.cancel().catch(() => {});
  }
}

export async function probeUbuntuCiMirror(mirror, { signal, fetchImpl = fetch, now = () => performance.now() }) {
  if (!UBUNTU_CI_MIRRORS.includes(mirror)) throw new Error('Unreviewed Ubuntu mirror');
  const started = now();
  const metadata = ['noble', 'noble-security'].map(async suite => {
    const prefix = await readPrefix(`${mirror}/dists/${suite}/InRelease`, 64, signal, fetchImpl);
    if (!new TextDecoder().decode(prefix).startsWith('-----BEGIN PGP SIGNED MESSAGE-----')) {
      throw new Error('Ubuntu mirror metadata is not PGP signed');
    }
  });
  const index = readPrefix(`${mirror}/dists/noble/main/binary-amd64/Packages.xz`, UBUNTU_CI_PROBE_BYTES, signal, fetchImpl);
  // These are reachability/content probes only. APT still authenticates the
  // full InRelease and package hashes against the existing Ubuntu key below.
  const [, , payload] = await Promise.all([...metadata, index]);
  if (payload.byteLength !== UBUNTU_CI_PROBE_BYTES ||
      ![0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00].every((byte, i) => payload[i] === byte)) {
    throw new Error('Ubuntu mirror did not deliver the expected package-index sample');
  }
  return { bytes: payload.byteLength, elapsedMs: Math.max(0, now() - started) };
}

function sudo(args, input) {
  const result = spawnSync('sudo', args, {
    ...(input === undefined ? { stdio: 'inherit' } : { input, encoding: 'utf8', stdio: ['pipe', 'ignore', 'inherit'] }),
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`CI APT command failed (${result.status}): ${args[0]}`);
}

export async function configureCiApt({
  platform = process.platform, githubActions = process.env.GITHUB_ACTIONS,
  readSource = readFileSync, chooseMirror = selectUbuntuCiMirror, runCommand = sudo, log = console.log,
} = {}) {
  if (platform !== 'linux' || githubActions !== 'true') {
    throw new Error('APT preparation is limited to the GitHub Actions Linux runner.');
  }
  const source = readSource(UBUNTU_SOURCES_PATH, 'utf8');
  // On hosted runners Azure can serve the index in 130 ms yet stall for
  // minutes on the browser packages. Probe it in parallel for outages.
  const mirror = await chooseMirror(undefined, undefined, {
    fallbackMirror: AZURE_MIRROR,
    onMeasurement: (url, sample) =>
      log(`[ci:apt] ${url}: ${sample.bytes} bytes and both metadata prefixes in ${Math.round(sample.elapsedMs)}ms`),
  });
  log(`[ci:apt] Using ${mirror === AZURE_MIRROR ? 'fallback' : 'preferred'} mirror ${mirror}`);
  runCommand(['tee', UBUNTU_SOURCES_PATH], ubuntuCiSources(source, mirror));
  runCommand(['tee', '/etc/apt/apt.conf.d/zzzz-ci-network'], ubuntuCiAptConfiguration());
  // Fail here on stale/missing repository metadata, before Playwright spends
  // its entire installation timeout trying to download packages from it.
  runCommand(['timeout', `${UBUNTU_CI_UPDATE_TIMEOUT_SECONDS}s`, 'apt-get', '-o', 'APT::Update::Error-Mode=any', 'update']);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await configureCiApt();
}
