<?php
/* Invoked only by one tiny, hosting-bound /direct/host.php bootstrap. */
require_once __DIR__ . '/static-host.php';

function sh_config($root, $hostId)
{
    $bindings = array(
        'ovh-static-001' => array(
            'account' => 'inrcycd',
            'origin' => 'https://s-native-001.inrcy.fr',
            'publicRoot' => '/home/inrcycd/inrcy-native-admin-001-fa631376-992c-4120-9dbb-72b03d094a03/direct'
        ),
        'ovh-static-002' => array(
            'account' => 'inrcyew',
            'origin' => 'https://s-native-002.inrcy.fr',
            'publicRoot' => '/home/inrcyew/inrcy-native-admin-002-a1ebacb9-f18e-4b63-a648-d3cd6988494b/direct'
        )
    );
    $b = $bindings[$hostId] ?? null;
    if (!$b || $root !== '/home/' . $b['account'] . '/.inrcy-static-host-v1') sh_fail('SITE_STATIC_HOST_CONFIG');
    if (PHP_OS_FAMILY !== 'Linux' || version_compare(PHP_VERSION, '8.1.0', '<') || !function_exists('fsync') || !function_exists('posix_geteuid')) sh_fail('SITE_STATIC_HOST_RUNTIME');
    sh_dir($root, true);
    $c = json_decode(sh_file($root . '/config.json', 32768), true, 16, JSON_THROW_ON_ERROR);
    $key = base64_decode($c['key'] ?? '', true);
    if (!is_array($c) || array_diff(array_keys($c), array(
        'hostId',
        'privateRoot',
        'publicRoot',
        'origin',
        'releaseRoot',
        'key',
        'atomicMode',
        'atomicModeVerified',
        'enabled',
        'deletionEnabled',
        'approvedSourceHash',
        'approvedEndpointHash'
    )) || ($c['hostId'] ?? null) !== $hostId || ($c['privateRoot'] ?? null) !== $root || ($c['publicRoot'] ?? null) !== $b['publicRoot'] || ($c['origin'] ?? null) !== $b['origin'] || ($c['releaseRoot'] ?? null) !== '/home/' . $b['account'] . '/.inrcy-static-releases-v1' || !is_string($key) || strlen($key) !== 32 || base64_encode($key) !== $c['key'] || !in_array($c['atomicMode'] ?? null, array(
        'symlink',
        'rewrite'
    ), true) || !is_bool($c['enabled'] ?? null) || !is_bool($c['deletionEnabled'] ?? false) || !is_bool($c['atomicModeVerified'] ?? null) || ($c['approvedSourceHash'] ?? null) !== hash_file('sha256', __DIR__ . '/static-host.php') || ($c['approvedEndpointHash'] ?? null) !== hash_file('sha256', __FILE__)) sh_fail('SITE_STATIC_HOST_CONFIG');
    sh_dir($c['publicRoot'], false);
    sh_dir($c['releaseRoot'], false);
    foreach (array(
        'sites',
        'nonces'
    ) as $d) sh_dir($root . '/' . $d, true);
    return $c;
}

function sh_endpoint($root, $hostId)
{
    ini_set('display_errors', '0');
    ini_set('log_errors', '0');
    error_reporting(0);
    umask(0077);
    $GLOBALS['sh_deadline'] = microtime(true) + 25;
    $c = null;
    $requestId = null;
    $requestHash = null;
    try {
        if (PHP_SAPI === 'cli' || ($_SERVER['REQUEST_METHOD'] ?? null) !== 'POST' || ($_SERVER['HTTPS'] ?? null) !== 'on' || (int)($_SERVER['SERVER_PORT'] ?? 0) !== 443 || strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '')[0])) !== 'application/json' || parse_url($_SERVER['REQUEST_URI'] ?? '', PHP_URL_PATH) !== '/direct/host.php') sh_fail('SITE_STATIC_HOST_HTTPS_REQUIRED');
        $c = sh_config($root, $hostId);
        if (strtolower($_SERVER['HTTP_HOST'] ?? '') !== parse_url($c['origin'], PHP_URL_HOST)) sh_fail('SITE_STATIC_HOST_HTTPS_REQUIRED');
        $raw = file_get_contents('php://input', false, null, 0, 2097153);
        $headers = array(
            'request' => $_SERVER['HTTP_X_INRCY_STATIC_REQUEST'] ?? '',
            'timestamp' => $_SERVER['HTTP_X_INRCY_STATIC_TIMESTAMP'] ?? '',
            'signature' => $_SERVER['HTTP_X_INRCY_STATIC_SIGNATURE'] ?? ''
        );
        list($packet, $requestHash) = sh_request($c, $raw, $headers, time());
        $requestId = $packet['requestId'];
        $nonce = $root . '/nonces/' . $requestId;
        $h = fopen($nonce, 'x');
        if (!$h) sh_fail('SITE_STATIC_HOST_REPLAY');
        try {
            if (fwrite($h, $requestHash) !== 64 || !fflush($h) || !fsync($h)) sh_fail('SITE_STATIC_HOST_DURABILITY');
        } finally {
            fclose($h);
        }
        sh_sync_dir(dirname($nonce));
        $removed = 0;
        foreach (scandir($root . '/nonces') as $name) {
            if ($removed >= 20) break;
            if (!preg_match('/^[a-f0-9]{32}$/D', $name)) continue;
            $p = $root . '/nonces/' . $name;
            $s = lstat($p);
            if ($s && !is_link($p) && is_file($p) && $s['uid'] === posix_geteuid() && $s['mtime'] < time() - 300) {
                unlink($p);
                $removed++;
            }
        }
        $result = sh_dispatch($c, $packet['operation'] ?? null, $packet['payload'] ?? null);
        $body = array(
            'version' => 1,
            'requestId' => $requestId,
            'requestHash' => $requestHash,
            'ok' => true,
            'result' => $result
        );
    } catch (Throwable $e) {
        $code = $e->getMessage();
        if (!preg_match('/^SITE_STATIC_HOST_[A-Z_]{3,80}$/D', $code)) $code = 'SITE_STATIC_HOST_UNAVAILABLE';
        http_response_code(in_array($code, array(
            'SITE_STATIC_HOST_INVALID_REQUEST',
            'SITE_STATIC_HOST_CONFLICT'
        ), true) ? 409 : 503);
        $body = array(
            'version' => 1,
            'requestId' => $requestId,
            'requestHash' => $requestHash,
            'ok' => false,
            'code' => $code
        );
    }
    header('Content-Type: application/json');
    header('Cache-Control: no-store, private');
    if ($c && $requestId && $requestHash) {
        $response = sh_response_packet($c, $body, $requestHash, time());
        header('X-Inrcy-Static-Timestamp: ' . $response['timestamp']);
        header('X-Inrcy-Static-Signature: ' . $response['signature']);
        echo $response['text'];
    } else echo sh_json(array(
        'ok' => false,
        'code' => 'SITE_STATIC_HOST_REJECTED'
    ));
}
