<?php
/* Host-local static deployment only. Include performs no work, SQL, HTTP or
 * WordPress call. Config and all journals live outside the document root. */

function sh_fail($code = 'SITE_STATIC_HOST_INVALID_REQUEST')
{
    throw new RuntimeException($code);
}

function sh_uuid($v)
{
    return is_string($v) && preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D', $v);
}

function sh_hex($v)
{
    return is_string($v) && preg_match('/^[a-f0-9]{64}$/D', $v);
}

function sh_json($v)
{
    return json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
}

function sh_tick()
{
    if (isset($GLOBALS['sh_deadline']) && microtime(true) >= $GLOBALS['sh_deadline']) sh_fail('SITE_STATIC_HOST_DEADLINE');
}

function sh_owner($s)
{
    if (function_exists('posix_geteuid') && $s['uid'] !== posix_geteuid()) sh_fail('SITE_STATIC_HOST_OWNER');
}

function sh_dir($p, $private = true, $create = false)
{
    if (!file_exists($p) && $create) {
        if (!mkdir($p, $private ? 0700 : 0755) || !chmod($p, $private ? 0700 : 0755)) sh_fail('SITE_STATIC_HOST_FILESYSTEM');
    }
    $s = lstat($p);
    if (!$s || is_link($p) || !is_dir($p) || realpath($p) !== $p || ($s['mode'] & 0022) !== 0 || $private && ($s['mode'] & 0077) !== 0) sh_fail('SITE_STATIC_HOST_DIRECTORY');
    sh_owner($s);
}

function sh_file($p, $max = 2097152)
{
    $s = lstat($p);
    if (!$s || is_link($p) || !is_file($p) || realpath($p) !== $p || $s['size'] > $max) sh_fail('SITE_STATIC_HOST_FILE');
    sh_owner($s);
    return file_get_contents($p);
}

function sh_sync_dir($p)
{
    $h = fopen($p, 'r');
    if (!$h || !fsync($h)) sh_fail('SITE_STATIC_HOST_DURABILITY');
    fclose($h);
}

function sh_write($p, $bytes, $mode = 0600, $replace = false)
{
    sh_tick();
    if (is_link($p)) sh_fail('SITE_STATIC_HOST_COLLISION');
    if (file_exists($p)) {
        if (!$replace) {
            if (hash('sha256', sh_file($p)) !== hash('sha256', $bytes)) sh_fail('SITE_STATIC_HOST_CONFLICT');
            return;
        }
        sh_file($p);
    }
    sh_dir(dirname($p), false);
    $tmp = $p . '.' . bin2hex(random_bytes(12)) . '.tmp';
    $h = fopen($tmp, 'x');
    if (!$h) sh_fail('SITE_STATIC_HOST_FILESYSTEM');
    try {
        if (fwrite($h, $bytes) !== strlen($bytes) || !fflush($h) || !fsync($h) || !chmod($tmp, $mode)) sh_fail('SITE_STATIC_HOST_DURABILITY');
    } finally {
        fclose($h);
    }
    if (!rename($tmp, $p)) sh_fail('SITE_STATIC_HOST_FILESYSTEM');
    sh_sync_dir(dirname($p));
}

function sh_save($p, $value)
{
    sh_write($p, sh_json($value) . "\n", 0600, true);
}

function sh_mkdirs($root, $relative, $private = false)
{
    sh_dir($root, $private);
    $at = $root;
    foreach (explode('/', $relative) as $part) {
        if (($part !== '.releases' && !preg_match('/^[a-z0-9][a-z0-9._-]{0,199}$/D', $part)) || $part === '.' || $part === '..') sh_fail();
        $at .= '/' . $part;
        sh_dir($at, $private, true);
    }
    return $at;
}

function sh_path($p)
{
    if (!is_string($p) || strlen($p) > 200 || !preg_match('#^[a-z0-9][a-z0-9._/-]*$#D', $p) || count(explode('/', $p)) > 8) return false;
    foreach (explode('/', $p) as $x) if ($x === '' || $x === '.' || $x === '..' || $x[0] === '.' || str_ends_with($x, '.')) return false;
    return $p === 'inrcy-manifest.json' || preg_match('/\.(html|css|js|xml|txt)$/D', $p);
}

function sh_scope($p, $publish = false)
{
    $allowed = array(
        'siteId',
        'accountId',
        'operationId',
        'expectedVersion'
    );
    if ($publish) $allowed = array_merge($allowed, array(
        'manifestHash',
        'files'
    ));
    if (!is_array($p) || array_diff(array_keys($p), $allowed) || !sh_uuid($p['siteId'] ?? null) || !sh_uuid($p['accountId'] ?? null) || !sh_uuid($p['operationId'] ?? null) || !is_int($p['expectedVersion'] ?? null) || $p['expectedVersion'] < 0) sh_fail();
    return array(
        'siteId' => $p['siteId'],
        'accountId' => $p['accountId'],
        'operationId' => $p['operationId'],
        'expectedVersion' => $p['expectedVersion']
    );
}

function sh_bundle($c, $p)
{
    $s = sh_scope($p, true);
    $files = $p['files'] ?? null;
    if (!is_array($files) || !array_is_list($files) || count($files) < 2 || count($files) > 64 || !sh_hex($p['manifestHash'] ?? null)) sh_fail();
    $entries = array();
    $content = array();
    $total = 0;
    foreach ($files as $f) {
        if (!is_array($f) || array_diff(array_keys($f), array(
            'path',
            'content'
        )) || !sh_path($f['path'] ?? null) || !is_string($f['content'] ?? null) || str_contains($f['content'], "\0") || isset($entries[$f['path']])) sh_fail();
        $bytes = strlen($f['content']);
        if ($bytes < 1 || $bytes > 262144 || ($total += $bytes) > 1048576) sh_fail();
        $entries[$f['path']] = array(
            'path' => $f['path'],
            'sha256' => hash('sha256', $f['content']),
            'bytes' => $bytes
        );
        $content[$f['path']] = $f['content'];
    }
    if (isset($content['inrcy-manifest.json']) && strlen($content['inrcy-manifest.json']) > 32768) sh_fail();
    if (!isset($content['inrcy-manifest.json'], $content['index.html']) || hash('sha256', $content['inrcy-manifest.json']) !== $p['manifestHash']) sh_fail();
    $m = json_decode($content['inrcy-manifest.json'], true, 32, JSON_THROW_ON_ERROR);
    if (($m['format'] ?? null) !== 'inrcy-static-site' || ($m['formatVersion'] ?? null) !== 1 || ($m['rendererVersion'] ?? null) !== 1 || ($m['siteId'] ?? null) !== $s['siteId'] || ($m['publicationId'] ?? null) !== $s['operationId'] || ($m['version'] ?? null) !== $s['expectedVersion'] + 1 || !sh_hex($m['projectHash'] ?? null) || !is_bool($m['indexable'] ?? null) || !is_array($m['pages'] ?? null) || count($m['pages']) < 1 || count($m['pages']) > 8 || !is_array($m['files'] ?? null) || count($m['files']) !== count($files) - 1) sh_fail();
    $base = parse_url($m['baseUrl'] ?? '');
    if (!$base || ($base['scheme'] ?? null) !== 'https' || !preg_match('/^[a-z0-9.-]+$/D', $base['host'] ?? '') || isset($base['user']) || isset($base['pass']) || isset($base['port']) || isset($base['query']) || isset($base['fragment']) || !str_ends_with($base['path'] ?? '', '/')) sh_fail();
    if (($m['assetsBaseUrl'] ?? null) !== $c['origin'] . '/direct/assets/' . $s['siteId'] . '/' . $s['operationId'] . '/') sh_fail();
    $seen = array();
    foreach ($m['files'] as $f) {
        $path = $f['path'] ?? null;
        if (!is_string($path) || $path === 'inrcy-manifest.json' || isset($seen[$path]) || !isset($entries[$path]) || ($f['sha256'] ?? null) !== $entries[$path]['sha256'] || ($f['bytes'] ?? null) !== $entries[$path]['bytes']) sh_fail();
        $seen[$path] = true;
    }
    foreach ($m['pages'] as $page) if (!is_array($page) || !is_string($page['key'] ?? null) || !is_string($page['path'] ?? null) || !str_ends_with($page['path'], '.html') || !isset($entries[$page['path']]) || !is_string($page['url'] ?? null) || !str_starts_with($page['url'], $m['baseUrl'])) sh_fail();
    return array(
        'manifest' => $m,
        'entries' => array_values($entries),
        'content' => $content
    );
}

function sh_technical($c, $site)
{
    return $c['origin'] . '/direct/sites/' . $site . '/current/';
}

function sh_headers($manifest)
{
    $prefix = "Header unset X-Robots-Tag\nHeader always unset X-Robots-Tag\n";
    $host = parse_url($manifest['baseUrl'], PHP_URL_HOST);
    if (($manifest['indexable'] ?? false) !== true || in_array($host, array(
        's-native-001.inrcy.fr',
        's-native-002.inrcy.fr'
    ), true)) return $prefix . "Header always set X-Robots-Tag \"noindex, nofollow\"\n";
    $pattern = 'm#^' . preg_quote($host, '#') . '(?::443)?$#i';
    return $prefix . 'Header always set X-Robots-Tag "noindex, nofollow" "expr=%{HTTP_HOST} !~ ' . $pattern . "\"\n" . 'Header always set X-Robots-Tag "index, follow" "expr=%{HTTP_HOST} =~ ' . $pattern . "\"\n";
}

function sh_assets_rules()
{
    return "Options -Indexes\nHeader unset X-Robots-Tag\nHeader always unset X-Robots-Tag\n" . "Header always set X-Robots-Tag \"noindex, nofollow\"\n" . "Header always set Cache-Control \"public, max-age=31536000, immutable\"\n";
}

function sh_rewrite($hash, $entries, $headers = '')
{
    $text = "# iNrCy static release " . $hash . "\nOptions -Indexes\n" . $headers . "RewriteEngine On\nRewriteRule ^\\.releases(?:/|$) - [F,END]\n";
    foreach ($entries as $f) {
        $p = $f['path'];
        $target = '.releases/' . $hash . '/' . $p;
        $escaped = preg_quote($p, '#');
        if ($p === 'index.html') $text .= 'RewriteRule ^$ ' . $target . " [END]\n";
        elseif (str_ends_with($p, '/index.html')) $text .= 'RewriteRule ^' . preg_quote(substr($p, 0, - 11), '#') . '/?$ ' . $target . " [END]\n";
        $text .= 'RewriteRule ^' . $escaped . '$ ' . $target . " [END]\n";
    }
    return $text;
}

function sh_validate_release($dir, $entries, $serverHeaders = null)
{
    sh_dir($dir, false);
    $allowed = array();
    foreach ($entries as $f) {
        $p = $dir . '/' . $f['path'];
        $allowed[$f['path']] = true;
        $b = sh_file($p, 262144);
        if (strlen($b) !== $f['bytes'] || hash('sha256', $b) !== $f['sha256']) sh_fail('SITE_STATIC_HOST_RELEASE_CHANGED');
    }
    if ($serverHeaders !== null) {
        if (sh_file($dir . '/.htaccess', 131072) !== $serverHeaders) sh_fail('SITE_STATIC_HOST_RELEASE_CHANGED');
        $allowed['.htaccess'] = true;
    }
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS));
    foreach ($it as $f) {
        if ($f->isLink() || !$f->isFile() || !isset($allowed[str_replace('\\', '/', substr($f->getPathname(), strlen($dir) + 1))])) sh_fail('SITE_STATIC_HOST_RELEASE_CHANGED');
    }
}

function sh_response($scope, $state = null, $op = null)
{
    $receipt = $op['receipt'] ?? null;
    $version = $receipt['version'] ?? ($state['currentVersion'] ?? 0);
    return array(
        'status' => $receipt ? 'published' : ($op['status'] ?? 'absent'),
        'siteId' => $scope['siteId'],
        'accountId' => $scope['accountId'],
        'operationId' => $scope['operationId'],
        'version' => $version,
        'currentVersion' => $state['currentVersion'] ?? 0,
        'manifestHash' => $receipt['manifestHash'] ?? ($op['manifestHash'] ?? null),
        'receipt' => $receipt,
        'retryPublishSafe' => false,
        'notApplied' => false,
        'retryProof' => null
    );
}

function sh_paths($c, $scope)
{
    return array(
        'private' => $c['privateRoot'] . '/sites/' . $scope['siteId'],
        'public' => $c['publicRoot'] . '/sites/' . $scope['siteId'],
        'operation' => $c['privateRoot'] . '/sites/' . $scope['siteId'] . '/operations/' . $scope['operationId'] . '.json',
        'release' => $c['releaseRoot'] . '/' . $scope['siteId'] . '/' . $scope['operationId']
    );
}

function sh_load($c, $scope, $paths)
{
    $file = $paths['private'] . '/state.json';
    if (!file_exists($file)) return null;
    $s = json_decode(sh_file($file, 131072), true, 32, JSON_THROW_ON_ERROR);
    if (($s['hostId'] ?? null) !== $c['hostId'] || ($s['siteId'] ?? null) !== $scope['siteId'] || ($s['accountId'] ?? null) !== $scope['accountId'] || !is_int($s['currentVersion'] ?? null)) sh_fail('SITE_STATIC_HOST_CONFLICT');
    return $s;
}

function sh_operation($paths, $scope)
{
    if (!file_exists($paths['operation'])) return null;
    $o = json_decode(sh_file($paths['operation'], 131072), true, 32, JSON_THROW_ON_ERROR);
    if (($o['scope'] ?? null) !== $scope) sh_fail('SITE_STATIC_HOST_CONFLICT');
    return $o;
}

function sh_pointer_matches($c, $paths, $op)
{
    $current = $paths['public'] . '/current';
    if ($c['atomicMode'] === 'symlink') {
        if (!is_link($current) || readlink($current) !== $paths['release']) return false;
        sh_validate_release($paths['release'], $op['entries'], $op['serverHeaders']);
        return true;
    }
    if (is_link($current) || !is_dir($current) || !is_file($current . '/.htaccess')) return false;
    if (hash('sha256', sh_file($current . '/.htaccess', 131072)) !== hash('sha256', $op['rewrite'])) return false;
    sh_validate_release($current . '/.releases/' . $op['manifestHash'], $op['entries']);
    return true;
}

function sh_reconcile($c, $scope, $paths, $state, $op)
{
    if (!$op || !isset($op['receiptCandidate']) || ($op['status'] ?? null) !== 'unknown') return array(
        $state,
        $op
    );
    if (sh_pointer_matches($c, $paths, $op)) {
        $receipt = $op['receiptCandidate'];
        $receipt['observedAt'] = gmdate('c');
        if ($state['currentVersion'] !== $scope['expectedVersion'] && $state['currentVersion'] !== $receipt['version']) sh_fail('SITE_STATIC_HOST_CONFLICT');
        $state['currentVersion'] = $receipt['version'];
        $state['receipt'] = $receipt;
        if ($c['atomicMode'] === 'rewrite') $state['pointerHash'] = hash('sha256', $op['rewrite']);
        $op['receipt'] = $receipt;
        $op['status'] = 'published';
        sh_save($paths['private'] . '/state.json', $state);
        sh_save($paths['operation'], $op);
    }
    return array(
        $state,
        $op
    );
}
/** Called under this site's exclusive lock. This proves an untouched prepared
 * operation, not a provider rejection. Same-op late sends remain CAS-idempotent. */

function sh_expected_pointer($c, $scope, $paths, $state)
{
    $current = $paths['public'] . '/current';
    if ($state['currentVersion'] === 0) {
        if (!file_exists($current) && !is_link($current)) {
            return true;
        }
        // A first rewrite deployment can have installed only its deny guard.
        return $c['atomicMode'] === 'rewrite' && !is_link($current) && is_dir($current) && sh_file($current . '/.htaccess') === "Require all denied\n";
    }
    if (!isset($state['receipt'])) {
        return false;
    }
    $oldScope = $scope;
    $oldScope['operationId'] = $state['receipt']['operationId'];
    $oldScope['expectedVersion'] = $state['currentVersion'] - 1;
    $oldPaths = sh_paths($c, $oldScope);
    $oldOperation = sh_operation($oldPaths, $oldScope);
    return $oldOperation && isset($oldOperation['receipt']) && sh_pointer_matches($c, $oldPaths, $oldOperation);
}
/** Missing files are resumable; present bytes, paths and control files must
 * already match the immutable intent. Torn temp files remain a hard refusal. */

function sh_partial_tree($directory, $entries, $serverFiles = array())
{
    if (!file_exists($directory) && !is_link($directory)) {
        return true;
    }
    sh_dir($directory, false);
    $expected = array();
    foreach ($entries as $entry) {
        $expected[$entry['path']] = $entry;
    }
    foreach ($serverFiles as $name => $content) {
        $expected[$name] = array(
            'sha256' => hash('sha256', $content),
            'bytes' => strlen($content)
        );
    }
    $iterator = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($directory, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::SELF_FIRST);
    foreach ($iterator as $file) {
        if ($file->isLink()) {
            return false;
        }
        $relative = str_replace('\\', '/', substr($file->getPathname(), strlen($directory) + 1));
        if ($file->isDir()) {
            sh_dir(str_replace('\\', '/', $file->getPathname()), false);
            $knownPrefix = false;
            foreach ($expected as $name => $entry) {
                if (str_starts_with($name, $relative . '/')) {
                    $knownPrefix = true;
                    break;
                }
            }
            if (!$knownPrefix) {
                return false;
            }
            continue;
        }
        if (!$file->isFile() || !isset($expected[$relative])) {
            return false;
        }
        $bytes = sh_file(str_replace('\\', '/', $file->getPathname()), 262144);
        if (strlen($bytes) !== $expected[$relative]['bytes'] || hash('sha256', $bytes) !== $expected[$relative]['sha256']) {
            return false;
        }
    }
    return true;
}

function sh_stage_intent_matches($scope, $operation)
{
    if (($operation['status'] ?? null) !== 'unknown' || ($operation['scope'] ?? null) !== $scope || !is_string($operation['manifestContent'] ?? null) || strlen($operation['manifestContent']) > 32768 || hash('sha256', $operation['manifestContent']) !== ($operation['manifestHash'] ?? null) || !is_array($operation['entries'] ?? null)) {
        return false;
    }
    $manifest = json_decode($operation['manifestContent'], true, 32, JSON_THROW_ON_ERROR);
    if (($manifest['siteId'] ?? null) !== $scope['siteId'] || ($manifest['publicationId'] ?? null) !== $scope['operationId'] || ($manifest['version'] ?? null) !== $scope['expectedVersion'] + 1 || ($operation['serverHeaders'] ?? null) !== sh_headers($manifest)) {
        return false;
    }
    $expected = array();
    foreach ($manifest['files'] ?? array() as $file) {
        if (!sh_path($file['path'] ?? null) || !sh_hex($file['sha256'] ?? null) || !is_int($file['bytes'] ?? null) || isset($expected[$file['path']])) {
            return false;
        }
        $expected[$file['path']] = array(
            'path' => $file['path'],
            'sha256' => $file['sha256'],
            'bytes' => $file['bytes']
        );
    }
    $expected['inrcy-manifest.json'] = array(
        'path' => 'inrcy-manifest.json',
        'sha256' => $operation['manifestHash'],
        'bytes' => strlen($operation['manifestContent'])
    );
    if (count($expected) !== count($operation['entries'])) {
        return false;
    }
    foreach ($operation['entries'] as $entry) {
        if (!isset($expected[$entry['path']]) || $expected[$entry['path']] !== $entry) {
            return false;
        }
        unset($expected[$entry['path']]);
    }
    return !$expected;
}

function sh_staged_files_match($c, $scope, $paths, $operation)
{
    if (!sh_stage_intent_matches($scope, $operation)) {
        return false;
    }
    $controls = $c['atomicMode'] === 'symlink' ? array(
        '.htaccess' => $operation['serverHeaders']
    ) : array();
    if (!sh_partial_tree($paths['release'], $operation['entries'], $controls)) {
        return false;
    }
    $assets = array();
    foreach ($operation['entries'] as $entry) {
        if (str_starts_with($entry['path'], 'assets/')) {
            $entry['path'] = substr($entry['path'], 7);
            $assets[] = $entry;
        }
    }
    if (!sh_partial_tree($c['publicRoot'] . '/assets/' . $scope['siteId'] . '/' . $scope['operationId'], $assets, array(
        '.htaccess' => sh_assets_rules()
    ))) {
        return false;
    }
    if ($c['atomicMode'] === 'rewrite') {
        $current = $paths['public'] . '/current';
        if (is_link($current)) {
            return false;
        }
        if (is_dir($current)) {
            foreach (scandir($current) as $name) {
                if (!in_array($name, array(
                    '.',
                    '..',
                    '.htaccess',
                    '.releases'
                ), true)) {
                    return false;
                }
            }
            if (!sh_partial_tree($current . '/.releases/' . $operation['manifestHash'], $operation['entries'])) {
                return false;
            }
        }
    }
    return true;
}

function sh_read_result($c, $scope, $paths, $state, $op)
{
    $result = sh_response($scope, $state, $op);
    if ($op && $state['currentVersion'] === $scope['expectedVersion'] && ($op['status'] ?? null) === 'unknown' && !isset($op['receipt']) && sh_expected_pointer($c, $scope, $paths, $state) && sh_staged_files_match($c, $scope, $paths, $op)) {
        $result['retryPublishSafe'] = true;
        $result['notApplied'] = true;
        $result['retryProof'] = array(
            'version' => 2,
            'hostId' => $c['hostId'],
            'siteId' => $scope['siteId'],
            'accountId' => $scope['accountId'],
            'operationId' => $scope['operationId'],
            'expectedVersion' => $scope['expectedVersion'],
            'currentVersion' => $state['currentVersion'],
            'manifestHash' => $op['manifestHash'],
            'observedAt' => gmdate('c'),
            'publicationIntentPresent' => true,
            'newReleaseAbsent' => !file_exists($paths['release']),
            'currentExpectedPointerVerified' => true,
            'publicationIntentMatches' => true,
            'stagedFilesOwnedAndMatching' => true,
            'noForeignFiles' => true
        );
        return $result;
    }
    if (!$op || ($op['status'] ?? null) !== 'prepared' || array_diff(array_keys($op), array(
        'scope',
        'status',
        'manifestHash'
    )) || !sh_hex($op['manifestHash'] ?? null) || $state['currentVersion'] !== $scope['expectedVersion'] || file_exists($paths['release']) || is_link($paths['release']) || file_exists($c['publicRoot'] . '/assets/' . $scope['siteId'] . '/' . $scope['operationId'])) return $result;
    $current = $paths['public'] . '/current';
    $verified = false;
    if ($state['currentVersion'] === 0) $verified = !file_exists($current) && !is_link($current);
    elseif (isset($state['receipt'])) {
        $old = $scope;
        $old['operationId'] = $state['receipt']['operationId'];
        $old['expectedVersion'] = $state['currentVersion'] - 1;
        $oldPaths = sh_paths($c, $old);
        $oldOp = sh_operation($oldPaths, $old);
        $verified = $oldOp && isset($oldOp['receipt']) && sh_pointer_matches($c, $oldPaths, $oldOp);
    }
    if (!$verified) return $result;
    $result['retryPublishSafe'] = true;
    $result['notApplied'] = true;
    $result['retryProof'] = array(
        'version' => 1,
        'hostId' => $c['hostId'],
        'siteId' => $scope['siteId'],
        'accountId' => $scope['accountId'],
        'operationId' => $scope['operationId'],
        'expectedVersion' => $scope['expectedVersion'],
        'currentVersion' => $state['currentVersion'],
        'manifestHash' => $op['manifestHash'],
        'observedAt' => gmdate('c'),
        'publicationIntentPresent' => false,
        'newReleaseAbsent' => true,
        'currentExpectedPointerVerified' => true
    );
    return $result;
}

// Compare every remaining file with a server-owned publication record. A retry may find
// fewer files, but may never adopt additional ones, follow links or cross site roots.
function sh_removal_tree($root, $entries)
{
    if (!file_exists($root) && !is_link($root)) return array();
    if (!sh_partial_tree($root, $entries)) sh_fail('SITE_STATIC_HOST_CONFLICT');
    $items = array();
    $iterator = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::CHILD_FIRST);
    foreach ($iterator as $item) {
        sh_tick();
        $path = str_replace('\\', '/', $item->getPathname());
        $stat = lstat($path);
        if (!$stat || !str_starts_with($path, $root . '/') || realpath($path) !== $path || is_link($path)
            || (!$item->isDir() && (!$item->isFile() || $stat['nlink'] !== 1))) sh_fail('SITE_STATIC_HOST_CONFLICT');
        sh_owner($stat);
        $items[] = array($path, $stat);
    }
    $items[] = array($root, lstat($root));
    return $items;
}

function sh_erase_checked($items)
{
    foreach ($items as [$path, $before]) {
        sh_tick();
        clearstatcache(true, $path);
        $after = lstat($path);
        if (!$after || realpath($path) !== $path || is_link($path) || $before['dev'] !== $after['dev']
            || $before['ino'] !== $after['ino'] || $before['mode'] !== $after['mode']) sh_fail('SITE_STATIC_HOST_CONFLICT');
        sh_owner($after);
        if (is_dir($path)) {
            if (!rmdir($path)) sh_fail('SITE_STATIC_HOST_FILESYSTEM');
        } elseif ($after['nlink'] !== 1 || $after['size'] !== $before['size'] || $after['mtime'] !== $before['mtime'] || !unlink($path)) {
            sh_fail('SITE_STATIC_HOST_FILESYSTEM');
        }
    }
}

function sh_erasure_entry($path, $content)
{
    return array('path' => $path, 'bytes' => strlen($content), 'sha256' => hash('sha256', $content));
}

// Runs under the same exclusive lock as prepare and publish. Keep a minimal receipt
// so a lost response can be replayed and a delayed publish cannot recreate this site.
function sh_remove($c, $scope, $paths, $state, $publication, $hash)
{
    $conflict = 'SITE_STATIC_HOST_CONFLICT';
    $receipt = array('deleted'=>true, 'hostId'=>$c['hostId'], 'siteId'=>$scope['siteId'], 'accountId'=>$scope['accountId'],
        'operationId'=>$scope['operationId'], 'version'=>$scope['expectedVersion'], 'publicationId'=>$publication, 'manifestHash'=>$hash);
    if (!$state || $state['currentVersion'] !== $scope['expectedVersion'] || $scope['operationId'] === $publication) sh_fail($conflict);
    $phase = $state['removalPhase'] ?? null;
    if ($phase === null) {
        if (($state['receipt']['operationId'] ?? null) !== $publication || ($state['receipt']['manifestHash'] ?? null) !== $hash
            || !sh_expected_pointer($c, $scope, $paths, $state)) sh_fail($conflict);
    } elseif (($state['removal'] ?? null) !== $receipt || !in_array($phase, array('started','offline','done'), true)) {
        sh_fail($conflict);
    }
    $id = $scope['siteId'];
    $ops = $paths['private'] . '/operations';
    $assets = $c['publicRoot'] . '/assets/' . $id;
    $releases = $c['releaseRoot'] . '/' . $id;
    $view = $paths['public'];
    $current = $view . '/current';
    $statePath = $paths['private'] . '/state.json';
    $linkMode = $c['atomicMode'] === 'symlink';
    $journal = $pages = $static = $versions = array();
    $matched = false;
    if (file_exists($ops) || is_link($ops)) {
        sh_dir($ops);
        foreach (array_diff(scandir($ops), array('.', '..')) as $name) {
            sh_tick();
            $key = substr($name, 0, -5);
            if (!sh_uuid($key) || $name !== $key . '.json') sh_fail($conflict);
            $bytes = sh_file($ops . '/' . $name, 131072);
            $op = json_decode($bytes, true, 32, JSON_THROW_ON_ERROR);
            $source = $op['scope'] ?? null;
            if (sh_scope($source) !== $source || $source['siteId'] !== $id || $source['accountId'] !== $scope['accountId']
                || $source['operationId'] !== $key || $op['status'] !== 'published' || $source['expectedVersion'] >= $state['currentVersion']
                || !sh_hex($op['manifestHash'] ?? null) || ($op['receipt']['hostId'] ?? null) !== $c['hostId']
                || $op['receipt']['manifestHash'] !== $op['manifestHash'] || $op['receipt']['files'] !== $op['entries']) sh_fail($conflict);
            $journal[] = sh_erasure_entry($name, $bytes);
            $matched = $matched || ($key === $publication && $op['manifestHash'] === $hash && $source['expectedVersion'] + 1 === $state['currentVersion']);
            foreach ($op['entries'] as $entry) {
                if (!sh_path($entry['path']) || !sh_hex($entry['sha256'])) sh_fail($conflict);
                $versions[] = array_merge($entry, array('path'=>$key . '/' . $entry['path']));
                if (!$linkMode) $pages[] = array_merge($entry, array('path'=>'current/.releases/' . $op['manifestHash'] . '/' . $entry['path']));
                if (str_starts_with($entry['path'], 'assets/')) $static[] = array_merge($entry, array('path'=>$key . '/' . substr($entry['path'], 7)));
            }
            if ($linkMode) $versions[] = sh_erasure_entry($key . '/.htaccess', $op['serverHeaders']);
            elseif ($key === $publication) $pages[] = sh_erasure_entry('current/.htaccess', $op['rewrite']);
            $static[] = sh_erasure_entry($key . '/.htaccess', sh_assets_rules());
        }
    }
    if ($phase === 'done' && $journal) sh_fail($conflict);
    $opFiles = sh_removal_tree($ops, $journal);
    if ($phase === null || $phase === 'started') {
        if (!$matched) sh_fail($conflict);
        if ($linkMode && (file_exists($view) || is_link($view))) {
            sh_dir($view, false);
            if (array_diff(scandir($view), array('.', '..', 'current')) ||
                (file_exists($current) || is_link($current)) && (!is_link($current) || readlink($current) !== $releases . '/' . $publication)) sh_fail($conflict);
        }
        $webFiles = $linkMode ? array() : sh_removal_tree($view, $pages);
        $assetFiles = sh_removal_tree($assets, $static);
        $releaseFiles = sh_removal_tree($releases, $versions);
        $state = array('version'=>1,'hostId'=>$c['hostId'],'siteId'=>$id,'accountId'=>$scope['accountId'],
            'currentVersion'=>$scope['expectedVersion'], 'removal'=>$receipt,'removalPhase'=>'started');
        sh_save($statePath, $state);
        if ($linkMode && is_link($current) && !unlink($current)) sh_fail('SITE_STATIC_HOST_FILESYSTEM');
        if ($linkMode && is_dir($view) && !rmdir($view)) sh_fail('SITE_STATIC_HOST_FILESYSTEM');
        sh_erase_checked($webFiles);
        sh_erase_checked($assetFiles);
        sh_erase_checked($releaseFiles);
        $state['removalPhase'] = 'offline';
        sh_save($statePath, $state);
    }
    foreach (array($view, $releases, $assets) as $root) {
        if (is_link($root) || file_exists($root)) sh_fail($conflict);
        sh_sync_dir(dirname($root));
    }
    if ($phase !== 'done') {
        sh_erase_checked($opFiles);
        $state['removalPhase'] = 'done';
        sh_save($statePath, $state);
    }
    return $receipt;
}

function sh_dispatch($c, $operation, $payload)
{
    if (!in_array($operation, array(
        'prepare',
        'read',
        'publish',
        'remove'
    ), true)) sh_fail();
    if ($operation === 'remove') {
        if (($c['deletionEnabled'] ?? false) !== true || !sh_uuid($payload['publicationId'] ?? null)
            || !sh_hex($payload['manifestHash'] ?? null) || ($payload['expectedVersion'] ?? 0) < 1) sh_fail();
        $publication = $payload['publicationId'];
        $manifestHash = $payload['manifestHash'];
        unset($payload['publicationId'], $payload['manifestHash']);
    }
    $prepareHash = null;
    if ($operation === 'prepare') {
        if (!sh_hex($payload['manifestHash'] ?? null)) sh_fail();
        $prepareHash = $payload['manifestHash'];
        unset($payload['manifestHash']);
    }
    $scope = sh_scope($payload, $operation === 'publish');
    $bundle = $operation === 'publish' ? sh_bundle($c, $payload) : null;
    $paths = sh_paths($c, $scope);
    sh_dir($c['privateRoot'], true);
    sh_dir($c['publicRoot'], false);
    sh_dir($c['releaseRoot'], false);
    if ($operation === 'remove' && !file_exists($paths['private'])) sh_fail('SITE_STATIC_HOST_CONFLICT');
    if ($operation === 'read' && !file_exists($paths['private'])) return sh_response($scope);
    if ($operation !== 'read' && ($c['enabled'] ?? false) !== true) sh_fail('SITE_STATIC_HOST_DISABLED');
    if (!file_exists($paths['private'])) {
        if ($scope['expectedVersion'] !== 0) sh_fail('SITE_STATIC_HOST_CONFLICT');
        sh_mkdirs($c['privateRoot'], 'sites/' . $scope['siteId'], true);
    }
    sh_dir($paths['private'], true);
    $lockPath = $paths['private'] . '/lock';
    if (file_exists($lockPath)) sh_file($lockPath, 64);
    $lock = fopen($lockPath, 'c+');
    if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) sh_fail('SITE_STATIC_HOST_BUSY');
    $a = fstat($lock);
    $b = lstat($lockPath);
    if (is_link($lockPath) || $a['dev'] !== $b['dev'] || $a['ino'] !== $b['ino']) sh_fail('SITE_STATIC_HOST_BUSY');
    try {
        $state = sh_load($c, $scope, $paths);
        if ($operation === 'remove') return sh_remove($c, $scope, $paths, $state, $publication, $manifestHash);
        if (isset($state['removalPhase'])) sh_fail('SITE_STATIC_HOST_CONFLICT');
        $op = $state ? sh_operation($paths, $scope) : null;
        if (!$state) {
            if ($operation === 'read') return sh_response($scope);
            if (file_exists($paths['public']) || is_link($paths['public'])) sh_fail('SITE_STATIC_HOST_COLLISION');
            $state = array(
                'version' => 1,
                'hostId' => $c['hostId'],
                'siteId' => $scope['siteId'],
                'accountId' => $scope['accountId'],
                'currentVersion' => 0,
                'receipt' => null
            );
            sh_save($paths['private'] . '/state.json', $state);
        }
        if (file_exists($paths['public']) || is_link($paths['public'])) sh_dir($paths['public'], false);
        $requestedHash = $prepareHash ?? ($payload['manifestHash'] ?? null);
        if ($requestedHash && $op && $op['manifestHash'] !== null && $op['manifestHash'] !== $requestedHash) sh_fail('SITE_STATIC_HOST_CONFLICT');
        list($state, $op) = sh_reconcile($c, $scope, $paths, $state, $op);
        if ($op && isset($op['receipt']) && $state['currentVersion'] === $op['receipt']['version'] && !sh_pointer_matches($c, $paths, $op)) sh_fail('SITE_STATIC_HOST_RELEASE_CHANGED');
        if ($operation === 'read') return sh_read_result($c, $scope, $paths, $state, $op);
        if ($op && isset($op['receipt'])) return sh_response($scope, $state, $op);
        if ($state['currentVersion'] !== $scope['expectedVersion']) sh_fail('SITE_STATIC_HOST_CONFLICT');
        sh_mkdirs($paths['private'], 'operations', true);
        sh_mkdirs($c['publicRoot'], 'sites/' . $scope['siteId'], false);
        if (!$op) {
            $op = array(
                'scope' => $scope,
                'status' => 'prepared',
                'manifestHash' => $prepareHash
            );
            sh_save($paths['operation'], $op);
        }
        if ($operation === 'prepare') return sh_response($scope, $state, $op);
        if (($c['atomicModeVerified'] ?? false) !== true) sh_fail('SITE_STATIC_HOST_ATOMIC_MODE_UNVERIFIED');
        if (($op['status'] ?? null) === 'unknown' && !isset($op['receipt'])) {
            $proof = sh_read_result($c, $scope, $paths, $state, $op);
            if (!$proof['retryPublishSafe'] || ($op['manifestContent'] ?? null) !== $bundle['content']['inrcy-manifest.json'] || $op['entries'] !== $bundle['entries']) {
                return sh_response($scope, $state, $op);
            }
        }
        // The complete immutable manifest is durable BEFORE staging any file.
        $op['manifestHash'] = $payload['manifestHash'];
        $op['status'] = 'unknown';
        $op['entries'] = $bundle['entries'];
        $op['manifestContent'] = $bundle['content']['inrcy-manifest.json'];
        $op['serverHeaders'] = sh_headers($bundle['manifest']);
        sh_save($paths['operation'], $op);
        $release = sh_mkdirs($c['releaseRoot'], $scope['siteId'] . '/' . $scope['operationId'], false);
        foreach ($bundle['content'] as $p => $b) {
            if (dirname($p) !== '.') sh_mkdirs($release, dirname($p), false);
            sh_write($release . '/' . $p, $b, 0644);
        }
        if ($c['atomicMode'] === 'symlink') sh_write($release . '/.htaccess', $op['serverHeaders'], 0644);
        sh_validate_release($release, $bundle['entries'], $c['atomicMode'] === 'symlink' ? $op['serverHeaders'] : null);
        $assets = sh_mkdirs($c['publicRoot'], 'assets/' . $scope['siteId'] . '/' . $scope['operationId'], false);
        foreach ($bundle['content'] as $p => $b) if (str_starts_with($p, 'assets/')) {
            $a = substr($p, 7);
            if (dirname($a) !== '.') sh_mkdirs($assets, dirname($a), false);
            sh_write($assets . '/' . $a, $b, 0644);
        }
        sh_write($assets . '/.htaccess', sh_assets_rules(), 0644);
        $m = $bundle['manifest'];
        $receipt = array(
            'version' => $scope['expectedVersion'] + 1,
            'operationId' => $scope['operationId'],
            'siteId' => $scope['siteId'],
            'accountId' => $scope['accountId'],
            'hostId' => $c['hostId'],
            'manifestHash' => $payload['manifestHash'],
            'technicalUrl' => sh_technical($c, $scope['siteId']),
            'projectHash' => $m['projectHash'],
            'baseUrl' => $m['baseUrl'],
            'indexable' => $m['indexable'],
            'pages' => $m['pages'],
            'files' => $bundle['entries'],
            'observedAt' => gmdate('c')
        );
        $op['receiptCandidate'] = $receipt;
        $op['rewrite'] = sh_rewrite($payload['manifestHash'], $bundle['entries'], $op['serverHeaders']);
        sh_save($paths['operation'], $op);
        $current = $paths['public'] . '/current';
        if ($c['atomicMode'] === 'symlink') {
            sh_tick();
            if (file_exists($current) || is_link($current)) {
                if (!is_link($current) || !$state['receipt']) sh_fail('SITE_STATIC_HOST_COLLISION');
                $previous = $c['releaseRoot'] . '/' . $scope['siteId'] . '/' . $state['receipt']['operationId'];
                if (readlink($current) !== $previous) sh_fail('SITE_STATIC_HOST_CONFLICT');
            }
            $temp = $paths['public'] . '/.current-' . bin2hex(random_bytes(12));
            if (!symlink($release, $temp) || !rename($temp, $current)) sh_fail('SITE_STATIC_HOST_FILESYSTEM');
            sh_sync_dir($paths['public']);
        } else {
            if (is_link($current)) sh_fail('SITE_STATIC_HOST_COLLISION');
            if (!file_exists($current)) {
                sh_dir($current, false, true);
                sh_write($current . '/.htaccess', "Require all denied\n", 0644);
            }
            sh_dir($current, false);
            if ($state['receipt']) {
                if (!is_file($current . '/.htaccess') || hash('sha256', sh_file($current . '/.htaccess')) !== $state['pointerHash']) sh_fail('SITE_STATIC_HOST_CONFLICT');
            } else if (sh_file($current . '/.htaccess') !== "Require all denied\n") sh_fail('SITE_STATIC_HOST_COLLISION');
            $publicRelease = sh_mkdirs($current, '.releases/' . $payload['manifestHash'], false);
            foreach ($bundle['content'] as $p => $b) {
                if (dirname($p) !== '.') sh_mkdirs($publicRelease, dirname($p), false);
                sh_write($publicRelease . '/' . $p, $b, 0644);
            }
            sh_validate_release($publicRelease, $bundle['entries']);
            sh_write($current . '/.htaccess', $op['rewrite'], 0644, true);
            $state['pointerHash'] = hash('sha256', $op['rewrite']);
        }
        if (!sh_pointer_matches($c, $paths, $op)) sh_fail('SITE_STATIC_HOST_COMMIT_UNPROVED');
        $receipt['observedAt'] = gmdate('c');
        $state['currentVersion'] = $receipt['version'];
        $state['receipt'] = $receipt;
        $op['receipt'] = $receipt;
        $op['status'] = 'published';
        sh_save($paths['private'] . '/state.json', $state);
        sh_save($paths['operation'], $op);
        return sh_response($scope, $state, $op);
    } finally {
        if (is_resource($lock)) {
            flock($lock, LOCK_UN);
            fclose($lock);
        }
    }
}

function sh_request($c, $raw, $headers, $now)
{
    if (strlen($raw) > 2097152 || !preg_match('/^[a-f0-9]{32}$/D', $headers['request'] ?? '') || !preg_match('/^[0-9]{10,12}$/D', $headers['timestamp'] ?? '') || abs($now - (int) $headers['timestamp']) > 30 || !sh_hex($headers['signature'] ?? null)) sh_fail('SITE_STATIC_HOST_AUTH');
    $hash = hash('sha256', $raw);
    $key = base64_decode($c['key'], true);
    $expected = hash_hmac('sha256', "inrcy-static-host/request/v1\n" . $headers['timestamp'] . "\n" . $headers['request'] . "\n" . $hash, $key);
    if (!hash_equals($expected, $headers['signature'])) sh_fail('SITE_STATIC_HOST_AUTH');
    $b = json_decode($raw, true, 32, JSON_THROW_ON_ERROR);
    if (($b['version'] ?? null) !== 1 || ($b['hostId'] ?? null) !== $c['hostId'] || ($b['requestId'] ?? null) !== $headers['request'] || array_diff(array_keys($b), array(
        'version',
        'hostId',
        'requestId',
        'operation',
        'payload'
    ))) sh_fail();
    return array(
        $b,
        $hash
    );
}

function sh_response_packet($c, $body, $requestHash, $now)
{
    $text = sh_json($body);
    return array(
        'text' => $text,
        'timestamp' => (string) $now,
        'signature' => hash_hmac('sha256', "inrcy-static-host/response/v1\n" . $now . "\n" . $body['requestId'] . "\n" . $requestHash . "\n" . hash('sha256', $text), base64_decode($c['key'], true))
    );
}
