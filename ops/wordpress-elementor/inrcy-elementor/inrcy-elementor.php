<?php
/**
 * Plugin Name: iNrCy Site Companion
 * Description: Connect WordPress to iNrCy for content, visual styles, page management and SEO with scoped permissions and revision checks.
 * Version: 1.3.0
 * Requires PHP: 8.0
 * Requires at least: 6.5
 * Author: iNrCy
 * License: GPLv2 or later
 * License URI: https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain: inrcy-site-companion
 */
if (!defined('ABSPATH')) { exit; }

final class INRCY_Elementor {
    const MAX_DATA = 2097152;
    const MAX_TEXT = 8000;
    const MAX_ITEMS = 1000;
    const MAX_CHANGES = 100;

    public static function error($code, $status = 400) {
        return new WP_Error('inrcy_elementor_' . $code, __('This Elementor update needs verification.', 'inrcy-site-companion'), array('status' => $status));
    }
    public static function register() {
        // Only the signed-in editor can see the connector version on their
        // own REST profile. It does not grant capabilities on any document.
        register_rest_field('user', 'inrcy_site_companion', array(
            'get_callback' => static function ($user, $field, $request) {
                if ('edit' !== $request->get_param('context') || !isset($user['id'])
                    || (int) $user['id'] !== get_current_user_id() || !current_user_can('edit_pages')) {
                    return null;
                }
                return '1.3.0';
            },
            'schema' => array('type' => array('string', 'null'), 'context' => array('edit'), 'readonly' => true),
        ));
        register_rest_field(array('page', 'post'), 'inrcy_elementor', array(
            'get_callback' => function ($object, $field, $request) {
                if ($request->get_param('context') !== 'edit' || !isset($object['id']) || !current_user_can('edit_post', $object['id'])) { return null; }
                $state = self::read_state((int) $object['id']);
                return is_wp_error($state) ? null : $state;
            },
            'schema' => array('type' => array('object', 'null'), 'context' => array('edit'), 'readonly' => true),
        ));
        foreach (array('pages' => 'page', 'posts' => 'post') as $route => $type) {
            register_rest_route('inrcy-elementor/v1', '/' . $route . '/(?P<id>[1-9][0-9]{0,14})', array(
                'methods' => 'POST',
                'permission_callback' => function ($request) use ($type) { return self::assert_edit((int) $request->get_url_params()['id'], true, $type); },
                'callback' => function ($request) use ($type) { return self::update($request, $type); },
            ));
        }
    }
    public static function assert_edit($id, $write = false, $type = null) {
        $post = get_post($id);
        if (!$post || !in_array($post->post_type, array('page', 'post'), true) || ($type && $post->post_type !== $type)) { return self::error('not_found', 404); }
        if (!is_user_logged_in() || !current_user_can('edit_post', $id)) { return self::error('forbidden', 403); }
        if (!did_action('elementor/loaded') || get_post_meta($id, '_elementor_edit_mode', true) !== 'builder') { return self::error('not_supported', 422); }
        if (!in_array($post->post_status, array('publish', 'future', 'private', 'draft', 'pending'), true)) { return self::error('not_supported', 422); }
        if ($write) {
            $object = get_post_type_object($post->post_type);
            if (in_array($post->post_status, array('publish', 'future', 'private'), true) && (!$object || !current_user_can($object->cap->publish_posts))) { return self::error('forbidden', 403); }
            if (function_exists('wp_check_post_lock') && wp_check_post_lock($id)) { return self::error('locked', 409); }
        }
        return true;
    }
    private static function internal_state($id) {
        global $wpdb;
        // Intentionally uncached: revision checks must observe the authoritative
        // post row and exact original metadata, including other active editors.
        $rows = $wpdb->get_results($wpdb->prepare(
            "SELECT p.ID, p.post_type, p.post_modified, p.post_modified_gmt, p.post_status, p.post_title, m.meta_id, m.meta_value FROM {$wpdb->posts} p INNER JOIN {$wpdb->postmeta} m ON m.post_id=p.ID AND m.meta_key='_elementor_data' WHERE p.ID=%d", $id
        ), ARRAY_A);
        if (!is_array($rows) || count($rows) !== 1) { return self::error('not_supported', 422); }
        $state = $rows[0]; $raw = $state['meta_value'];
        if (!is_string($raw) || strlen($raw) > self::MAX_DATA) { return self::error('data_limit', 422); }
        $data = json_decode($raw);
        if (json_last_error() !== JSON_ERROR_NONE || !is_array($data)) { return self::error('invalid_data', 422); }
        $state['data'] = $data;
        $state['revision'] = hash('sha256', json_encode(array((int) $id, $raw, $state['post_modified'], $state['post_modified_gmt'], $state['post_status'], $state['post_title']), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
        return $state;
    }
    public static function read_state($id) {
        $allowed = self::assert_edit($id); if (is_wp_error($allowed)) { return $allowed; }
        $state = self::internal_state($id); if (is_wp_error($state)) { return $state; }
        $leaves = self::leaves($state['data']); if (is_wp_error($leaves)) { return $leaves; }
        $items = array();
        foreach ($leaves as $leaf) {
            $item = array('key' => $leaf['key'], 'text' => $leaf['text'], 'widgetType' => $leaf['widgetType']);
            if (isset($leaf['row'])) { $item['row'] = $leaf['row']; }
            $items[] = $item;
        }
        return array('version' => 1, 'revision' => $state['revision'], 'items' => $items);
    }
    private static function trim_text($value) { return preg_replace('/^[\s\p{Z}\x{FEFF}]+|[\s\p{Z}\x{FEFF}]+$/u', '', $value); }
    /** Byte offsets keep every original tag, attribute, comment and edge space. */
    private static function text_spans($html) {
        if (!is_string($html) || strlen($html) > 262144 || !preg_match('//u', $html)
            || preg_match('/<\s*(?:script|style|iframe|object|embed|form|input|textarea|svg|math|template)\b/iu', $html)
            || preg_match('/\{\{|\}\}|\[[^\]]*\]/u', html_entity_decode($html, ENT_QUOTES | ENT_HTML5, 'UTF-8'))) { return array(); }
        $segments = array(); $length = strlen($html); $start = 0; $pos = 0;
        while ($pos < $length) {
            if ($html[$pos] !== '<') { $pos++; continue; }
            if ($pos > $start) { $segments[] = array($start, substr($html, $start, $pos - $start)); }
            if (substr($html, $pos, 4) === '<!--') { $end = strpos($html, '-->', $pos + 4); if ($end === false) { return array(); } $pos = $end + 3; }
            else {
                if (!preg_match('/\G<\/?[a-z][a-z0-9:-]*(?=[\s\/>])/i', $html, $match, 0, $pos)) { return array(); }
                $quote = ''; $closed = false;
                while (++$pos < $length) {
                    $char = $html[$pos];
                    if ($quote !== '') { if ($char === $quote) { $quote = ''; } }
                    elseif ($char === '"' || $char === "'") { $quote = $char; }
                    elseif ($char === '>') { $pos++; $closed = true; break; }
                }
                if (!$closed) { return array(); }
            }
            $start = $pos;
        }
        if ($start < $length) { $segments[] = array($start, substr($html, $start)); }
        $spans = array();
        foreach ($segments as $segment) {
            preg_match_all('/&(?:#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]+);|[\s\S]/u', $segment[1], $tokens, PREG_OFFSET_CAPTURE);
            $first = null; $last = null;
            foreach ($tokens[0] as $token) {
                $decoded = html_entity_decode($token[0], ENT_QUOTES | ENT_HTML5, 'UTF-8');
                if (preg_match('/^[\s\p{Z}\x{FEFF}]*$/u', $decoded)) { continue; }
                if ($first === null) { $first = $token[1]; } $last = $token[1] + strlen($token[0]);
            }
            if ($first === null) { continue; }
            $text = self::trim_text(html_entity_decode(substr($segment[1], $first, $last - $first), ENT_QUOTES | ENT_HTML5, 'UTF-8'));
            if ($text === '' || strlen($text) > self::MAX_TEXT) { continue; }
            $spans[] = array('start' => $segment[0] + $first, 'length' => $last - $first, 'text' => $text);
        }
        return $spans;
    }
    /** Ignore inherited values, including bindings on the containing repeater.
     * Elementor normally stores repeater bindings on the individual row. */
    private static function static_field($settings, $field) {
        if (!is_object($settings) || !property_exists($settings, $field)) { return false; }
        foreach (array('__dynamic__', '__globals__') as $marker) {
            if (!property_exists($settings, $marker)) { continue; }
            $bindings = $settings->$marker;
            if ($bindings === array()) { continue; }
            if (!is_object($bindings)) { return false; }
            foreach ($bindings as $name => $ignored) {
                if ($name === $field || str_starts_with($name, $field . '.') || str_starts_with($name, $field . '[')) { return false; }
            }
        }
        return true;
    }

    /** Only explicit text controls. The client never supplies a JSON path,
     * a row index, a field name or any nested Elementor settings to patch. */
    private static function add_text_fields(&$leaves, $id, $widget, $settings, $path, $fields, $row = null) {
        foreach ($fields as $field) {
            if (!self::static_field($settings, $field)) { continue; }
            $value = $settings->$field;
            $value_path = array_merge($path, array($field));
            if (is_object($value) && ($value->{'$$type'} ?? '') === 'string' && is_string($value->value ?? null) && empty($value->disabled)
                && !array_diff(array_keys(get_object_vars($value)), array('$$type', 'value', 'disabled'))) {
                $value_path[] = 'value'; $value = $value->value;
            } elseif (is_object($value) && ($value->{'$$type'} ?? '') === 'html-v3' && empty($value->disabled)
                && is_object($value->value ?? null) && count(get_object_vars($value->value)) === 1 && is_object($value->value->content ?? null)
                && ($value->value->content->{'$$type'} ?? '') === 'string' && empty($value->value->content->disabled)
                && !array_diff(array_keys(get_object_vars($value)), array('$$type', 'value', 'disabled'))
                && !array_diff(array_keys(get_object_vars($value->value->content)), array('$$type', 'value', 'disabled'))) {
                $value_path = array_merge($value_path, array('value', 'content', 'value')); $value = $value->value->content->value ?? null;
            }
            if (!is_string($value)) { continue; }
            $control = $row === null ? $field : $field . '__' . $settings->_id;
            foreach (self::text_spans($value) as $segment => $span) {
                $key = $id . ':' . $control . ':' . $segment;
                if (isset($leaves[$key]) || strlen($key) > 128 || count($leaves) >= self::MAX_ITEMS) { return false; }
                $leaves[$key] = array_merge($span, array('key' => $key, 'widgetType' => $widget, 'row' => $row, 'path' => $value_path, 'value' => $value));
            }
        }
        return true;
    }

    private static function add_repeater(&$leaves, $id, $widget, $settings, $path, $list, $fields) {
        if (!self::static_field($settings, $list) || !is_array($settings->$list) || count($settings->$list) > self::MAX_ITEMS) { return true; }
        $rows = $settings->$list;
        $unique = array();
        foreach ($rows as $item) {
            $key = $item->_id ?? null;
            if (!is_string($key) || !preg_match('/^[a-zA-Z0-9_-]{1,32}$/D', $key)) { continue; }
            $unique[$key] = !isset($unique[$key]);
        }
        foreach ($rows as $index => $item) {
            // The ID, never the translated label or the position, identifies a
            // row. Skip both occurrences of a duplicate without losing siblings.
            if (!self::static_field($item, '_id') || !is_string($item->_id) || empty($unique[$item->_id])
                || !empty($item->isLocked) || !empty($item->_elementor_lock)) { continue; }
            if (!self::add_text_fields($leaves, $id, $widget, $item, array_merge($path, array($list, $index)), $fields, $index + 1)) { return false; }
        }
        return true;
    }

    private static function leaves($data) {
        $map = array(
            'heading' => array('title'), 'button' => array('text'), 'text-editor' => array('editor'),
            'icon-box' => array('title_text', 'description_text'), 'image-box' => array('title_text', 'description_text'),
            'testimonial' => array('testimonial_content', 'testimonial_name', 'testimonial_job'),
            'alert' => array('alert_title', 'alert_description'), 'counter' => array('title'),
            'call-to-action' => array('title', 'description', 'button'), 'flip-box' => array('title_text_a', 'description_text_a', 'title_text_b', 'description_text_b', 'button_text'),
            'e-heading' => array('title', 'text'), 'e-paragraph' => array('text', 'paragraph', 'editor'), 'e-button' => array('text'),
            'progress' => array('title', 'inner_text'), 'star-rating' => array('title'),
            'price-table' => array('heading', 'sub_heading', 'button_text', 'footer_additional_info'),
        );
        $repeaters = array(
            'icon-list' => array('icon_list', array('text')),
            'tabs' => array('tabs', array('tab_title', 'tab_content')),
            'accordion' => array('tabs', array('tab_title', 'tab_content')),
            'toggle' => array('tabs', array('tab_title', 'tab_content')),
            'nested-tabs' => array('tabs', array('tab_title')),
            'nested-accordion' => array('items', array('item_title')),
            'testimonial-carousel' => array('slides', array('content', 'name', 'title')),
            'reviews' => array('slides', array('content', 'name', 'title')),
            'slides' => array('slides', array('heading', 'description', 'button_text')),
            'price-list' => array('price_list', array('title', 'description')),
            'price-table' => array('features_list', array('item_text')),
        );
        $leaves = array(); $seen = array(); $visited = 0;
        $walk = function ($nodes, $path, $depth, $locked) use (&$walk, &$leaves, &$seen, &$visited, $map, $repeaters) {
            if (!is_array($nodes) || $depth > 64) { return false; }
            foreach ($nodes as $index => $node) {
                if (++$visited > 10000 || !is_object($node)) { return false; }
                $node_path = array_merge($path, array($index));
                $id = $node->id ?? null;
                if (!is_string($id) || !preg_match('/^[a-zA-Z0-9_-]{1,64}$/D', $id) || isset($seen[$id])) { return false; }
                $seen[$id] = true;
                $widget = $node->widgetType ?? '';
                $settings = $node->settings ?? null;
                $blocked = $locked || !is_string($widget) || !empty($node->isLocked) || !empty($settings->_elementor_lock)
                    || in_array($widget, array('template', 'global', 'loop-grid', 'loop-carousel'), true);
                if (!$blocked && ($node->elType ?? '') === 'widget' && is_object($settings)) {
                    $settings_path = array_merge($node_path, array('settings'));
                    $fields = $map[$widget] ?? array();
                    if ($widget === 'divider' && self::static_field($settings, 'look') && $settings->look === 'line_text') { $fields[] = 'text'; }
                    if ($widget === 'image' && self::static_field($settings, 'caption_source') && $settings->caption_source === 'custom') { $fields[] = 'caption'; }
                    if (!self::add_text_fields($leaves, $id, $widget, $settings, $settings_path, $fields)) { return false; }
                    if (isset($repeaters[$widget]) && !self::add_repeater($leaves, $id, $widget, $settings, $settings_path, ...$repeaters[$widget])) { return false; }
                }
                if (isset($node->elements) && !$walk($node->elements, array_merge($node_path, array('elements')), $depth + 1, $blocked)) { return false; }
            }
            return true;
        };
        return $walk($data, array(), 0, false) ? $leaves : self::error('ambiguous_data', 422);
    }
    /** Locate JSON string values without reserializing any unrelated data. */
    public static function string_locations($raw) {
        $pos = 0; $length = strlen($raw); $result = array(); $ambiguous = false;
        $space = function () use (&$pos, $raw, $length) { while ($pos < $length && strpos(" \t\r\n", $raw[$pos]) !== false) { $pos++; } };
        $string = function () use (&$pos, $raw, $length) { $start = $pos++; while ($pos < $length) { if ($raw[$pos] === '\\') { $pos += 2; continue; } if ($raw[$pos++] === '"') { break; } } return array($start, $pos - $start, json_decode(substr($raw, $start, $pos - $start))); };
        $walk = function ($path, $depth) use (&$walk, &$pos, &$result, &$ambiguous, $raw, $length, $space, $string) {
            $space(); if ($depth > 128 || $pos >= $length) { $ambiguous = true; return; }
            if ($raw[$pos] === '"') { $value = $string(); $result[json_encode($path)] = $value; }
            elseif ($raw[$pos] === '{') {
                $pos++; $space(); $keys = array();
                while ($pos < $length && $raw[$pos] !== '}') {
                    $key = $string();
                    // json_decode would silently select the last duplicate.
                    if (isset($keys[$key[2]])) { $ambiguous = true; return; }
                    $keys[$key[2]] = true;
                    $space(); $pos++; $walk(array_merge($path, array($key[2])), $depth + 1);
                    $space(); if ($ambiguous || $pos >= $length || $raw[$pos] !== ',') { break; } $pos++; $space();
                }
                $pos++;
            } elseif ($raw[$pos] === '[') {
                $pos++; $space(); $index = 0; while ($pos < $length && $raw[$pos] !== ']') { $walk(array_merge($path, array($index++)), $depth + 1); $space(); if ($ambiguous || $pos >= $length || $raw[$pos] !== ',') { break; } $pos++; $space(); } $pos++;
            } else { while ($pos < $length && strpos(",]} \t\r\n", $raw[$pos]) === false) { $pos++; } }
        };
        $walk(array(), 0); return $ambiguous ? array() : $result;
    }
    public static function update($request, $type) {
        global $wpdb;
        $id = (int) $request->get_url_params()['id']; $allowed = self::assert_edit($id, true, $type); if (is_wp_error($allowed)) { return $allowed; }
        if (strlen($request->get_body()) > 524288) { return self::error('request_limit', 413); }
        $input = $request->get_json_params();
        if (!is_array($input) || array_diff(array_keys($input), array('revision', 'changes')) || !is_string($input['revision'] ?? null)
            || !preg_match('/^[a-f0-9]{64}$/D', $input['revision']) || !is_array($input['changes'] ?? null)
            || count($input['changes']) < 1 || count($input['changes']) > self::MAX_CHANGES || array_keys($input['changes']) !== range(0, count($input['changes']) - 1)) { return self::error('invalid_request'); }
        $state = self::internal_state($id); if (is_wp_error($state)) { return $state; }
        if (!hash_equals($state['revision'], $input['revision'])) { return self::error('conflict', 409); }
        $leaves = self::leaves($state['data']); if (is_wp_error($leaves)) { return $leaves; }
        $groups = array(); $seen = array();
        foreach ($input['changes'] as $change) {
            if (!is_array($change) || count($change) !== 2 || array_diff(array_keys($change), array('key', 'text')) || !is_string($change['key'] ?? null)
                || strlen($change['key']) > 128 || !preg_match('/^[a-zA-Z0-9_-]+:[a-zA-Z0-9_-]+:[0-9]+$/D', $change['key']) || isset($seen[$change['key']])
                || !is_string($change['text'] ?? null) || strlen($change['text']) > self::MAX_TEXT || !preg_match('//u', $change['text'])
                || preg_match('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\[\]]|\{\{|\}\}/u', $change['text']) || self::trim_text($change['text']) !== $change['text'] || $change['text'] === '') { return self::error('invalid_change'); }
            $seen[$change['key']] = true;
            if (!isset($leaves[$change['key']])) { return self::error('unsupported_change', 422); }
            $leaf = $leaves[$change['key']]; $path = json_encode($leaf['path']);
            if (!isset($groups[$path])) { $groups[$path] = array('value' => $leaf['value'], 'edits' => array()); }
            $groups[$path]['edits'][] = array('start' => $leaf['start'], 'length' => $leaf['length'], 'value' => htmlspecialchars($change['text'], ENT_QUOTES | ENT_SUBSTITUTE | ENT_HTML5, 'UTF-8'));
        }
        $locations = self::string_locations($state['meta_value']); $patches = array();
        foreach ($groups as $path => $group) {
            if (!isset($locations[$path]) || $locations[$path][2] !== $group['value']) { return self::error('ambiguous_data', 422); }
            usort($group['edits'], function ($a, $b) { return $b['start'] <=> $a['start']; }); $value = $group['value'];
            foreach ($group['edits'] as $edit) { $value = substr_replace($value, $edit['value'], $edit['start'], $edit['length']); }
            $patches[] = array('start' => $locations[$path][0], 'length' => $locations[$path][1], 'value' => json_encode($value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
        }
        usort($patches, function ($a, $b) { return $b['start'] <=> $a['start']; }); $next = $state['meta_value'];
        foreach ($patches as $patch) { $next = substr_replace($next, $patch['value'], $patch['start'], $patch['length']); }
        if (strlen($next) > self::MAX_DATA || !is_array(json_decode($next))) { return self::error('invalid_data', 422); }
        $allowed = self::assert_edit($id, true, $type); if (is_wp_error($allowed)) { return $allowed; }
        if ($next !== $state['meta_value']) {
            // One database statement compares BOTH the exact Elementor bytes and
            // post identity/status/title/modified. Never overwrite a stale save.
            // update_post_meta() cannot atomically compare both tables; caches
            // are invalidated immediately below and the stored result is reread.
            $changed = $wpdb->query($wpdb->prepare(
                "UPDATE {$wpdb->postmeta} m INNER JOIN {$wpdb->posts} p ON p.ID=m.post_id INNER JOIN {$wpdb->postmeta} mode_meta ON mode_meta.post_id=p.ID AND mode_meta.meta_key='_elementor_edit_mode' AND mode_meta.meta_value='builder' SET m.meta_value=%s WHERE m.meta_id=%d AND m.post_id=%d AND m.meta_key='_elementor_data' AND BINARY m.meta_value=BINARY %s AND BINARY p.post_modified=BINARY %s AND BINARY p.post_modified_gmt=BINARY %s AND BINARY p.post_status=BINARY %s AND BINARY p.post_title=BINARY %s",
                $next, (int) $state['meta_id'], $id, $state['meta_value'], $state['post_modified'], $state['post_modified_gmt'], $state['post_status'], $state['post_title']
            ));
            if ($changed === false) { return self::error('storage_failed', 503); }
            if ($changed !== 1) { return self::error('conflict', 409); }
            self::invalidate($id);
        }
        $verified = self::internal_state($id);
        if (is_wp_error($verified) || $verified['meta_value'] !== $next || $verified['post_status'] !== $state['post_status'] || $verified['post_title'] !== $state['post_title']) { return self::error('verification_failed', 500); }
        return array('id' => $id, 'ok' => true);
    }
    public static function invalidate($id) {
        clean_post_cache($id); wp_cache_delete($id, 'post_meta');
        foreach (array('_elementor_element_cache', '_elementor_page_assets') as $key) { delete_post_meta($id, $key); }
        if (class_exists('Elementor\\Core\\Files\\CSS\\Post')) { try { \Elementor\Core\Files\CSS\Post::create($id)->delete(); } catch (\Throwable $error) { delete_post_meta($id, '_elementor_css'); } }
        else { delete_post_meta($id, '_elementor_css'); }
        if (function_exists('rocket_clean_post')) { rocket_clean_post($id); }
        if (function_exists('w3tc_flush_post')) { w3tc_flush_post($id); }
        if (function_exists('wpfc_clear_post_cache_by_id')) { wpfc_clear_post_cache_by_id($id); }
        // Third-party public hook, deliberately retaining LiteSpeed's prefix.
        do_action('litespeed_purge_post', $id);
        do_action('inrcy_elementor_after_verified_update', $id);
    }
}
add_action('rest_api_init', array('INRCY_Elementor', 'register'));
if (is_file(__DIR__ . '/design.php')) { require_once __DIR__ . '/design.php'; }
require_once __DIR__ . '/rank-math.php';
require_once __DIR__ . '/native-seo.php';
require_once __DIR__ . '/structure.php';
require_once __DIR__ . '/spacing.php';
require_once __DIR__ . '/appearance.php';
require_once __DIR__ . '/page-trash.php';
