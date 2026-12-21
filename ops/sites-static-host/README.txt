STATIC HOST V1 — SITE WEB PREMIUM BETA

Site Web is available to eligible Premium establishments and the approved
administrator. The New badge and beta information are visible independently
of access. Both the dashboard and the server check the active establishment.
Keep INRCY_SITE_ADMIN_PILOT_ENABLED and the administrator identity unchanged.
To return to admin-only access, set INRCY_SITE_RELEASE_AUDIENCE=admin and
turn the INRCY_SITE_PREMIUM_*_ENABLED flags and INRCY_SITE_PREMIUM_ENABLED off.
This also pauses professional recovery. Check outstanding operations first.

Changing these environment settings requires a new production deployment.
Do not delete sites, drafts, connections, receipts or domain records to close
professional access. Preserve the existing administrator pilot identity.

This package is isolated from the native WCD/WordPress service. Sites contain
only HTML/CSS/JS/XML/TXT and the exact generated inrcy-manifest.json. PHP runs
only the authenticated file deployment endpoint. No SQL, PDO, WordPress,
provider API, subprocess, arbitrary path or arbitrary executable is used.

Private server environment: INRCY_SITE_STATIC_HOSTS_JSON is an array of the
two exact host bindings below. The key is a fresh base64 32-byte random key
per hosting, distinct from every existing key and from the other host key.
Never put that key in stdout, CLI arguments, source, URL or a public file.
The TypeScript module is server-only. Public metadata helpers omit the key.

HOST 001
id: ovh-static-001
hostingKey: inrcycd.cluster100.hosting.ovh.net
endpoint: https://s-native-001.inrcy.fr/direct/host.php
publicRoot: /home/inrcycd/inrcy-native-admin-001-fa631376-992c-4120-9dbb-72b03d094a03/direct
documentRoot: inrcy-native-admin-001-fa631376-992c-4120-9dbb-72b03d094a03/direct
privateRoot: /home/inrcycd/.inrcy-static-host-v1
releaseRoot: /home/inrcycd/.inrcy-static-releases-v1

HOST 002
id: ovh-static-002
hostingKey: inrcyew.cluster100.hosting.ovh.net
endpoint: https://s-native-002.inrcy.fr/direct/host.php
publicRoot: /home/inrcyew/inrcy-native-admin-002-a1ebacb9-f18e-4b63-a648-d3cd6988494b/direct
documentRoot: inrcy-native-admin-002-a1ebacb9-f18e-4b63-a648-d3cd6988494b/direct
privateRoot: /home/inrcyew/.inrcy-static-host-v1
releaseRoot: /home/inrcyew/.inrcy-static-releases-v1

Each public bootstrap is copied as direct/host.php, with source lib files at
privateRoot/lib/{endpoint.php,static-host.php}; config.json stays private.
Private root/lib/sites/nonces directories 0700, private files 0600. The release
root is OUTSIDE webroot, contains public-content-only files, and uses 0755/0644
so Apache can read a qualified symlink target. No credential/journal goes there.
Public direct/sites/assets directories 0755; public bootstrap/assets 0644.
The existing parent .htaccess plans contain only Options -Indexes. They must
still be reobserved before installation; never overwrite native.php/config.

Protocol v1: HTTPS POST application/json, exact endpoint/host binding, 30s
timestamp, exclusive nonce, request/response HMAC with distinct static-host
request/response purposes. A request is <=2MiB, content <=1MiB, <=64 files,
each <=256KiB. Plain UTF8 only. Manifest hash is EXACT sha256 of manifest file
content, including newline; entries describe every other file. Native verifies
scope/site/publication/version, every filename, byte count and hash.

prepare(scope+manifestHash) binds the exact pending renderer artifact and
allocates only the owned filesystem binding; no public LIVE.
publish(scope+manifestHash+files) stages immutable releases, persists its intent,
then performs one same-filesystem atomic pointer/config rename under a site
lock. Changed payload for an existing operation, account adoption, unknown
pointer, stale version and foreign files are conflicts. No delete or stockfill.
read(scope) never switches public content; it may durably reconcile PRIVATE
journals from an already matching physical pointer plus all exact file hashes.
A transport/missing/unverified ACK is unknown. The backend reads the same
operation; it never blindly retries publish. The private intent now preserves
the COMPLETE renderer manifest before staging any bytes. A READ under the same
site lock can issue proof version 2 for an interrupted PRE-COMMIT stage only
when scope/manifest/entries match, every present file has the expected complete
bytes, missing files are known, no foreign entry exists, and the old pointer
and expected current version are still exact. The same operation and identical
bundle may complete its missing files, rechecking all invariants under lock.
No unknown state is reset; publication stays unknown until its real atomic
commit is observed. A torn temporary file or modified/foreign file is refused
and never overwritten or silently deleted. After commit, READ settles the same
receipt and no second switch is permitted.
The one internal-filesystem exception is a fresh signed READ with explicit
retryPublishSafe/notApplied proof, under the exclusive site lock: exact scope,
manifest and expected current version, either untouched prepared journal
(proof v1) or strictly verified partial private staging (proof v2), and a
verified old/absent pointer. Backend CAS may authorize
the SAME operation and SAME bytes again from that proof (<=60s). A late original
request and this explicit retry are deduplicated by the same native lock and
version CAS. This rule does not apply to OVH/provider unknown requests.

Atomic modes:
1 symlink: current -> exact owned release, swap via temporary symlink + rename.
   NOT QUALIFIED for OVH by local Windows tests. Must pass real Apache, UID,
   path, filesystem and rename probes on a disposable bounded owned test scope.
2 rewrite: real current directory, hidden immutable .releases/<manifestHash>,
   generated server-only .htaccess switched with rename. It denies direct
   .releases access; only explicit manifest routes are rewritten with Apache2.4
   END. Apache compatibility is NOT established by the PHP/FS tests. Initial
   current is denied until the first complete commit. Public path and assets
   serve no PHP from a bundle; no uploaded .htaccess is accepted.

Both modes require enabled=true and atomicModeVerified=true before publish.
Examples stay DISABLED and UNVERIFIED. The installer must qualify one mode
against real OVH before turning those flags on; it must not invent a proof.
CSS/JS under assets/ is copied wx to immutable direct/assets/siteId/operationId/
and kept across current changes. Manifest assetsBaseUrl must match that exact
host/site/operation URL, so an older HTML cannot fetch a newer mutable CSS.

HTTP robots contract (BOTH modes): server-owned per-site .htaccess first unsets
X-Robots-Tag in BOTH Apache onsuccess and always tables, then sets noindex by
default. Only indexable=true + exact custom manifest.baseUrl Host (case-insensitive,
optional :443) gets index,follow. Native platform Hostnames always stay noindex.
Rules use Header expr directly, not rewrite-renamed environment variables.
Symlink releases get a separate server-generated .htaccess excluded from the
renderer artifact hash and checked byte-for-byte; rewrite mode includes the same
headers in the switched config. Missing mod_headers/expr support fails closed.
Real Apache qualification MUST check preview + platform noindex, and custom
indexable response without inherited noindex. Local PHP tests prove generation,
not Apache's header processing. Required docs:
https://httpd.apache.org/docs/2.4/mod/mod_headers.html
https://httpd.apache.org/docs/2.4/expr.html

Rollback is a NEW publication at the next monotonically increasing version,
using retained reviewed content and a new operation, not a version decrement.
No rollback/delete command is exposed in v1. Cleanup requires a separate scoped
review; this endpoint never removes historical releases or native/WP data.

Local verification: node --test tests/sites/site-static-host.test.mjs
The test uses actual PHP8.3 file writes, locks, rename and journal recovery on
temporary Windows files. Only Windows POSIX metadata/directory-fsync differences
have test adapters. It does NOT prove Linux/OVH symlink or Apache semantics.

Professional technical publication
----------------------------------

Apply the professional creation migration 20261212165000 and static publication
migration 20261212170000 in order. The existing WordPress connector uses the
separate migration 20261212132531. Configure an existing verified static host
and its signing secret using the procedure above.

The Premium beta requires setting INRCY_SITE_RELEASE_AUDIENCE
to professional as well as INRCY_SITE_PREMIUM_ENABLED for establishment access
and the WordPress connector. INRCY_SITE_PREMIUM_CREATION_ENABLED enables
eligible creation. INRCY_SITE_PREMIUM_PUBLICATION_ENABLED enables publication at the
technical HTTPS address and recovery of previously accepted technical releases.
All three flags take the literal value true. The active Premium or Founder
contract must belong to the selected establishment. A separate establishment
requires its own approved contract.

The existing authenticated sites-direct cron resumes at most two professional
publications per pass. It checks the submitting member and establishment
contract before accessing the host. A receipt must identify the same account,
site, version, files and operation. The dashboard then checks the public HTML,
stylesheet and SEO files before offering the verified link.

INRCY_SITE_PREMIUM_DOMAINS_ENABLED=true enables connecting existing domains.
INRCY_SITE_PREMIUM_REGISTRATION_ENABLED=true also enables new purchases for
eligible owners with the reviewed registrar configuration, the v2 policy and
an eligible billing contract. Verify INRCY_DOMAIN_ORDER_ALERT_EMAIL and the
order notices migration before enabling purchases. Checking the beta must
never place a test order on a customer's account.

Keep the three INRCY_SITE_PREMIUM_PILOT_ settings together to protect the
reviewed demo snapshot and hostname. In professional mode they still restrict
that one establishment's publications without limiting access for others.

To suspend new professional technical releases and recovery, unset
INRCY_SITE_PREMIUM_PUBLICATION_ENABLED and redeploy the application. Keep the
tables, stored snapshots, hosting files and receipts. Requests already sent to
the host may complete. Restoring the flag lets the worker reconcile those
operations against their original receipt and immutable publication identifier.

Generated site removal

Use the reviewed PHP files and matching hashes on each host. Check the
publication and deletion flows on a disposable technical URL before enabling
deletionEnabled in both the private host configuration and its entry in
INRCY_SITE_STATIC_HOSTS_JSON. The flag defaults to false. The app also needs
the generated deletion migration. Working drafts do not require a host.

Only the owner may confirm deletion of an eligible generated project. Billing,
registration and domain routing remain separate. Resolve a protected domain
or an outstanding order first. Never send a WordPress address to this handler.
The signed request binds account, site, current version, publication and file
manifest. While removal is in progress, retry only with the same operation ID.
A private receipt remains to reject delayed publications. The operation never
deletes a host, another site's resources or a subscription.
