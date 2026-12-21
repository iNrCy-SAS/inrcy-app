<?php
/** Optional native Rank Math metadata. No front-end filters or remote requests. */
if ( ! defined( 'ABSPATH' ) ) { exit; }

final class INRCY_Rank_Math {
    const HISTORY_KEY = '_inrcy_rank_math_undo_v1';
    const TITLE_LIMIT = 200;
    const DESCRIPTION_LIMIT = 500;

    private static function error( $code, $status = 400 ) {
        return new WP_Error( 'inrcy_rank_math_' . $code, __( 'This SEO update needs verification.', 'inrcy-site-companion' ), array( 'status' => $status ) );
    }
    private static function active() {
        return defined( 'RANK_MATH_VERSION' ) && function_exists( 'rank_math' );
    }
    /**
     * Rank Math hides its keys from the generic custom fields editor. WordPress
     * then appends the normally unassigned edit_post_meta primitive even for
     * administrators. Recognize only that exact case, never another veto.
     */
    private static function rank_math_protection_only( $id, $key ) {
        global $wp_filter;
        if ( ! is_protected_meta( $key, 'post' ) ) { return false; }
        $found = false;
        foreach ( $wp_filter['is_protected_meta']->callbacks ?? array() as $callbacks ) {
            foreach ( $callbacks as $callback ) {
                $fn = $callback['function'];
                if ( ! is_array( $fn ) || ! is_object( $fn[0] ) || 'RankMath\Common' !== get_class( $fn[0] ) || 'hide_rank_math_meta' !== $fn[1] ) { return false; }
                $found = true;
            }
        }
        if ( ! $found ) { return false; }
        $user = wp_get_current_user();
        $edit = map_meta_cap( 'edit_post', $user->ID, $id );
        $required = map_meta_cap( 'edit_post_meta', $user->ID, $id, $key );
        if ( ! $edit || in_array( 'do_not_allow', $edit, true ) || $required !== array_merge( $edit, array( 'edit_post_meta' ) )
            || array_key_exists( 'edit_post_meta', $user->allcaps ) ) { return false; }

        // Check for removals/denials on a local copy. No user, role or hook is changed.
        $probe = $user->allcaps;
        $probe['edit_post_meta'] = true;
        $checked = apply_filters( 'user_has_cap', $probe, $required, array( 'edit_post_meta', $user->ID, $id, $key ), $user );
        foreach ( $required as $cap ) { if ( empty( $checked[ $cap ] ) ) { return false; } }
        return true;
    }
    private static function can_edit_pair( $id, $type ) {
        if ( ! current_user_can( 'rank_math_onpage_general' ) ) { return false; }
        $helper = '\RankMath\Rest\Rest_Helper';
        if ( is_callable( array( $helper, 'can_edit_post' ) ) && ! $helper::can_edit_post( $id ) ) { return false; }
        foreach ( array( 'rank_math_title', 'rank_math_description' ) as $key ) {
            $has_key_check = is_callable( array( $helper, 'can_edit_meta_key' ) );
            if ( $has_key_check && ! $helper::can_edit_meta_key( $key ) ) { return false; }
            $explicit_auth = has_filter( "auth_post_meta_{$key}" ) || has_filter( "auth_post_meta_{$key}_for_{$type}" ) || has_filter( "auth_post_{$type}_meta_{$key}" );
            if ( current_user_can( 'edit_post_meta', $id, $key ) ) {
                // A multisite super admin can have all primitives despite a key-specific veto.
                if ( $explicit_auth && in_array( 'edit_post_meta', map_meta_cap( 'edit_post_meta', get_current_user_id(), $id, $key ), true ) ) { return false; }
                continue;
            }
            $object = get_post_type_object( $type );
            if ( $explicit_auth || ! $has_key_check || ! $object || ! current_user_can( 'manage_options' )
                || ! current_user_can( $object->cap->publish_posts ) || ! self::rank_math_protection_only( $id, $key ) ) { return false; }
        }
        return true;
    }
    public static function allowed( $id, $write = false ) {
        $post = get_post( $id );
        if ( ! $post || ! in_array( $post->post_type, array( 'page', 'post' ), true ) ) { return self::error( 'not_found', 404 ); }
        if ( ! is_user_logged_in() || ! current_user_can( 'edit_post', $id ) ) { return self::error( 'forbidden', 403 ); }
        if ( ! self::active() ) { return self::error( 'not_supported', 422 ); }
        if ( ! in_array( $post->post_status, array( 'publish', 'future', 'private', 'draft', 'pending' ), true ) ) { return self::error( 'not_supported', 422 ); }
        if ( ! self::can_edit_pair( $id, $post->post_type ) ) { return self::error( 'forbidden', 403 ); }
        if ( $write ) {
            $type = get_post_type_object( $post->post_type );
            if ( in_array( $post->post_status, array( 'publish', 'future', 'private' ), true ) && ( ! $type || ! current_user_can( $type->cap->publish_posts ) ) ) { return self::error( 'forbidden', 403 ); }
            if ( function_exists( 'wp_check_post_lock' ) && wp_check_post_lock( $id ) ) { return self::error( 'locked', 409 ); }
        }
        return true;
    }
    private static function pair_hash( $pair ) { return hash( 'sha256', wp_json_encode( $pair ) ); }
    private static function history( $raw, $pair ) {
        $value = is_string( $raw ) ? json_decode( $raw, true ) : null;
        if ( ! is_array( $value ) || 1 !== ( $value['version'] ?? null ) || ! is_string( $value['token'] ?? null )
            || ( $value['after'] ?? null ) !== self::pair_hash( $pair ) || ! is_array( $value['previous'] ?? null )
            || array_keys( $value['previous'] ) !== array( 'title', 'description' ) ) { return null; }
        foreach ( $value['previous'] as $entry ) {
            if ( null !== $entry && ( ! is_string( $entry ) || strlen( $entry ) > 16384 || ! preg_match( '//u', $entry ) ) ) { return null; }
        }
        return $value;
    }
    /** Uncached current rows; locking reads serialize native editors and our pair changes. */
    private static function snapshot( $id, $locked = false ) {
        global $wpdb;
        $post = $locked
            ? $wpdb->get_row( $wpdb->prepare( "SELECT ID, post_type, post_status, post_title, post_modified, post_modified_gmt FROM {$wpdb->posts} WHERE ID=%d FOR UPDATE", $id ), ARRAY_A )
            : $wpdb->get_row( $wpdb->prepare( "SELECT ID, post_type, post_status, post_title, post_modified, post_modified_gmt FROM {$wpdb->posts} WHERE ID=%d", $id ), ARRAY_A );
        if ( $wpdb->last_error ) { return self::error( 'storage_failed', 503 ); }
        if ( ! is_array( $post ) || ! in_array( $post['post_type'], array( 'page', 'post' ), true ) ) { return self::error( 'not_found', 404 ); }
        $rows = $locked
            ? $wpdb->get_results( $wpdb->prepare( "SELECT meta_id, meta_key, meta_value FROM {$wpdb->postmeta} WHERE post_id=%d AND meta_key IN ('rank_math_title','rank_math_description','_inrcy_rank_math_undo_v1') ORDER BY meta_id FOR UPDATE", $id ), ARRAY_A )
            : $wpdb->get_results( $wpdb->prepare( "SELECT meta_id, meta_key, meta_value FROM {$wpdb->postmeta} WHERE post_id=%d AND meta_key IN ('rank_math_title','rank_math_description','_inrcy_rank_math_undo_v1') ORDER BY meta_id", $id ), ARRAY_A );
        if ( ! is_array( $rows ) || $wpdb->last_error ) { return self::error( 'storage_failed', 503 ); }
        $by_key = array();
        foreach ( $rows as $row ) {
            if ( ! in_array( $row['meta_key'], array( 'rank_math_title', 'rank_math_description', self::HISTORY_KEY ), true ) ) { return self::error( 'unsupported_data', 422 ); }
            if ( isset( $by_key[ $row['meta_key'] ] ) ) { return self::error( 'ambiguous_data', 422 ); }
            if ( ! is_string( $row['meta_value'] ) || strlen( $row['meta_value'] ) > 65536 || ! preg_match( '//u', $row['meta_value'] ) ) { return self::error( 'unsupported_data', 422 ); }
            $by_key[ $row['meta_key'] ] = $row;
        }
        $pair = array( 'title' => $by_key['rank_math_title']['meta_value'] ?? null, 'description' => $by_key['rank_math_description']['meta_value'] ?? null );
        foreach ( $pair as $text ) { if ( null !== $text && strlen( $text ) > 16384 ) { return self::error( 'data_limit', 422 ); } }
        $raw_history = $by_key[ self::HISTORY_KEY ]['meta_value'] ?? null;
        return array( 'post' => $post, 'rows' => $by_key, 'pair' => $pair, 'history' => self::history( $raw_history, $pair ),
            'revision' => hash( 'sha256', wp_json_encode( array( $post, $rows ) ) ) );
    }
    private static function dto( $state ) {
        return array( 'revision' => $state['revision'], 'title' => $state['pair']['title'] ?? '', 'description' => $state['pair']['description'] ?? '', 'canUndo' => null !== $state['history'] );
    }
    public static function read_state( $id ) {
        $allowed = self::allowed( $id ); if ( is_wp_error( $allowed ) ) { return $allowed; }
        $state = self::snapshot( $id ); return is_wp_error( $state ) ? $state : self::dto( $state );
    }
    public static function register() {
        register_rest_field( array( 'page', 'post' ), 'inrcy_rank_math', array(
            'get_callback' => function ( $object, $field, $request ) {
                if ( 'edit' !== $request->get_param( 'context' ) || ! isset( $object['id'] ) ) { return null; }
                $id = (int) $object['id'];
                if ( $id < 1 || ! is_user_logged_in() || ! current_user_can( 'edit_post', $id ) ) { return null; }
                $state = self::read_state( $id );
                if ( ! is_wp_error( $state ) ) { return $state; }
                // Never expose metadata, versions or database errors with a diagnostic.
                switch ( $state->get_error_code() ) {
                    case 'inrcy_rank_math_forbidden': return array( 'unavailable' => 'permissions' );
                    case 'inrcy_rank_math_not_supported': return array( 'unavailable' => self::active() ? 'unsupported' : 'inactive' );
                    case 'inrcy_rank_math_ambiguous_data': return array( 'unavailable' => 'ambiguous' );
                    case 'inrcy_rank_math_storage_failed': return array( 'unavailable' => 'storage' );
                    case 'inrcy_rank_math_unsupported_data':
                    case 'inrcy_rank_math_data_limit': return array( 'unavailable' => 'unsupported' );
                    default: return null;
                }
            },
            'schema' => array( 'type' => array( 'object', 'null' ), 'context' => array( 'edit' ), 'readonly' => true ),
        ) );
        register_rest_route( 'inrcy-elementor/v1', '/rank-math/(?P<id>[1-9][0-9]{0,14})', array(
            'methods' => 'POST', 'permission_callback' => function ( $request ) { return self::allowed( (int) $request->get_url_params()['id'], true ); },
            'callback' => array( __CLASS__, 'update' ),
        ) );
    }
    private static function valid_text( $text, $limit ) {
        if ( ! is_string( $text ) || strlen( $text ) > $limit * 4 || ! preg_match( '//u', $text ) ) { return false; }
        // Unicode code points, independently of optional mbstring installation.
        if ( preg_match_all( '/./us', $text ) > $limit || trim( $text ) !== $text || preg_match( '/[<>\[\]\p{C}]|\{\{|\}\}/u', $text ) ) { return false; }
        $decoded = html_entity_decode( $text, ENT_QUOTES | ENT_HTML5, 'UTF-8' );
        return ! preg_match( '/[<>\[\]\p{C}]|\{\{|\}\}/u', $decoded );
    }
    /** Nontransactional tables cannot safely change this metadata pair. */
    private static function transactional_storage() {
        global $wpdb;
        $tables = $wpdb->get_results( $wpdb->prepare( 'SHOW TABLE STATUS WHERE Name IN (%s,%s)', $wpdb->posts, $wpdb->postmeta ), ARRAY_A );
        if ( ! is_array( $tables ) || count( $tables ) !== 2 ) { return false; }
        $seen = array();
        foreach ( $tables as $table ) { if ( 'innodb' !== strtolower( $table['Engine'] ?? '' ) || ! in_array( $table['Name'] ?? '', array( $wpdb->posts, $wpdb->postmeta ), true ) ) { return false; } $seen[] = $table['Name']; }
        return count( array_unique( $seen ) ) === 2;
    }
    private static function store_value( $id, $key, $before, $next ) {
        global $wpdb;
        if ( null !== $before && $before['meta_value'] === $next ) { return true; }
        if ( null === $before ) { return null === $next || 1 === $wpdb->insert( $wpdb->postmeta, array( 'post_id' => $id, 'meta_key' => $key, 'meta_value' => $next ), array( '%d', '%s', '%s' ) ); }
        if ( null === $next ) { return 1 === $wpdb->query( $wpdb->prepare( "DELETE FROM {$wpdb->postmeta} WHERE meta_id=%d AND post_id=%d AND meta_key=%s AND BINARY meta_value=BINARY %s", (int) $before['meta_id'], $id, $key, $before['meta_value'] ) ); }
        return 1 === $wpdb->query( $wpdb->prepare( "UPDATE {$wpdb->postmeta} SET meta_value=%s WHERE meta_id=%d AND post_id=%d AND meta_key=%s AND BINARY meta_value=BINARY %s", $next, (int) $before['meta_id'], $id, $key, $before['meta_value'] ) );
    }
    public static function update( $request ) {
        global $wpdb;
        $id = (int) $request->get_url_params()['id'];
        $allowed = self::allowed( $id, true ); if ( is_wp_error( $allowed ) ) { return $allowed; }
        if ( strlen( $request->get_body() ) > 8192 ) { return self::error( 'request_limit', 413 ); }
        $input = $request->get_json_params();
        if ( ! is_array( $input ) || ! is_string( $input['revision'] ?? null ) || ! preg_match( '/^[a-f0-9]{64}$/D', $input['revision'] )
            || ! in_array( $input['operation'] ?? null, array( 'apply', 'undo' ), true ) || array_diff( array_keys( $input ), array( 'revision', 'operation', 'title', 'description' ) ) ) { return self::error( 'invalid_request' ); }
        $apply = 'apply' === $input['operation'];
        if ( $apply && ! array_key_exists( 'title', $input ) && ! array_key_exists( 'description', $input ) || ! $apply && ( array_key_exists( 'title', $input ) || array_key_exists( 'description', $input ) ) ) { return self::error( 'invalid_request' ); }
        foreach ( array( 'title' => self::TITLE_LIMIT, 'description' => self::DESCRIPTION_LIMIT ) as $key => $limit ) {
            if ( array_key_exists( $key, $input ) && ! self::valid_text( $input[ $key ], $limit ) ) { return self::error( 'invalid_text' ); }
        }
        if ( ! self::transactional_storage() || false === $wpdb->query( 'START TRANSACTION' ) ) { return self::error( 'storage_failed', 503 ); }
        $committed = false;
        try {
            $state = self::snapshot( $id, true ); if ( is_wp_error( $state ) ) { return $state; }
            if ( ! hash_equals( $state['revision'], $input['revision'] ) || ! $apply && null === $state['history'] ) { return self::error( 'conflict', 409 ); }
            $allowed = self::allowed( $id, true ); if ( is_wp_error( $allowed ) ) { return $allowed; }
            $next = $apply ? $state['pair'] : $state['history']['previous'];
            if ( $apply ) { foreach ( array( 'title', 'description' ) as $key ) { if ( array_key_exists( $key, $input ) ) { $next[ $key ] = $input[ $key ]; } } }
            if ( $next === $state['pair'] ) { return self::dto( $state ); }
            $history = wp_json_encode( array( 'version' => 1, 'token' => wp_generate_uuid4(), 'after' => self::pair_hash( $next ), 'previous' => $apply ? $state['pair'] : null ) );
            foreach ( array( 'title' => 'rank_math_title', 'description' => 'rank_math_description' ) as $key => $meta_key ) {
                if ( ! self::store_value( $id, $meta_key, $state['rows'][ $meta_key ] ?? null, $next[ $key ] ) ) { return self::error( 'write_failed', 500 ); }
            }
            if ( ! self::store_value( $id, self::HISTORY_KEY, $state['rows'][ self::HISTORY_KEY ] ?? null, $history ) ) { return self::error( 'write_failed', 500 ); }
            $verified = self::snapshot( $id, true );
            if ( is_wp_error( $verified ) || $verified['pair'] !== $next || $verified['post'] !== $state['post'] || ( $verified['rows'][ self::HISTORY_KEY ]['meta_value'] ?? null ) !== $history ) { return self::error( 'verification_failed', 500 ); }
            if ( false === $wpdb->query( 'COMMIT' ) ) { return self::error( 'verification_failed', 500 ); }
            $committed = true;
        } catch ( Throwable $error ) {
            return self::error( 'write_failed', 500 );
        } finally {
            if ( ! $committed ) { $wpdb->query( 'ROLLBACK' ); }
            clean_post_cache( $id ); wp_cache_delete( $id, 'post_meta' );
        }
        // Only SEO-related public caches are purged; no Elementor data/CSS is touched.
        if ( function_exists( 'rocket_clean_post' ) ) { rocket_clean_post( $id ); }
        if ( function_exists( 'w3tc_flush_post' ) ) { w3tc_flush_post( $id ); }
        if ( function_exists( 'wpfc_clear_post_cache_by_id' ) ) { wpfc_clear_post_cache_by_id( $id ); }
        do_action( 'litespeed_purge_post', $id );
        $readback = self::snapshot( $id );
        if ( is_wp_error( $readback ) || $readback['revision'] !== $verified['revision'] ) { return self::error( 'verification_failed', 500 ); }
        return self::dto( $readback );
    }
}
add_action( 'rest_api_init', array( 'INRCY_Rank_Math', 'register' ) );
