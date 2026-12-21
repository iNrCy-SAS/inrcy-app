<?php
/** Reviewed metadata for published posts and pages without an SEO provider. */
if ( ! defined( 'ABSPATH' ) ) { exit; }

final class INRCY_Native_SEO {
    const META_KEY = '_inrcy_native_seo_v1';
    const LIMITS   = array( 'title' => 200, 'description' => 500 );

    private static function error( $code, $status = 400 ) {
        return new WP_Error( 'inrcy_native_seo_' . $code, __( 'This SEO update needs verification.', 'inrcy-site-companion' ), array( 'status' => $status ) );
    }

    /** A provider installed after a review always takes precedence, including
     * on multisite. Never change its stored settings or filter its output. */
    private static function conflict() {
        foreach ( array( 'RANK_MATH_VERSION', 'WPSEO_VERSION', 'SEOPRESS_VERSION', 'AIOSEO_VERSION', 'AIOSEOP_VERSION',
            'THE_SEO_FRAMEWORK_VERSION', 'SLIM_SEO_VERSION', 'SQUIRRLY_VERSION', 'SMARTCRAWL_VERSION', 'WDS_VERSION',
            'WPMETA_SEO_VERSION', 'WP_META_SEO_VERSION', 'SEO_ULTIMATE_VERSION', 'SEOKEY_VERSION' ) as $constant ) {
            if ( defined( $constant ) ) { return true; }
        }
        if ( function_exists( 'rank_math' ) || function_exists( 'YoastSEO' ) || function_exists( 'aioseo' )
            || function_exists( 'seopress_init' ) || function_exists( 'the_seo_framework' ) ) { return true; }
        $plugins = (array) get_option( 'active_plugins', array() );
        if ( is_multisite() ) { $plugins = array_merge( $plugins, array_keys( (array) get_site_option( 'active_sitewide_plugins', array() ) ) ); }
        foreach ( $plugins as $plugin ) {
            if ( is_string( $plugin ) && preg_match( '~^(?:seo-by-rank-math(?:-pro)?|wordpress-seo(?:-premium)?|wp-seopress(?:-pro)?|all-in-one-seo-pack(?:-pro)?|aioseo-pro|autodescription|slim-seo|smartcrawl-seo|squirrly-seo|wp-meta-seo|seo-ultimate|seokey|sure-rank|surerank|seo-press|seo-simple-pack|platinum-seo-pack|bavoko-seo-tools)/~i', $plugin ) ) {
                return true;
            }
        }
        return false;
    }

    private static function published( $post ) {
        return $post && in_array( $post->post_type, array( 'page', 'post' ), true ) && 'publish' === $post->post_status && '' === $post->post_password;
    }

    public static function allowed( $id, $write = false ) {
        if ( ! is_user_logged_in() || ! current_user_can( 'edit_post', $id ) ) { return self::error( 'forbidden', 403 ); }
        $post = get_post( $id );
        if ( ! $post || ! in_array( $post->post_type, array( 'page', 'post' ), true ) ) { return self::error( 'not_found', 404 ); }
        $type = get_post_type_object( $post->post_type );
        if ( ! $type || ! current_user_can( $type->cap->publish_posts ) ) { return self::error( 'forbidden', 403 ); }
        if ( ! self::published( $post ) || self::conflict() ) { return self::error( 'not_supported', 422 ); }
        if ( $write && function_exists( 'wp_check_post_lock' ) && wp_check_post_lock( $id ) ) { return self::error( 'locked', 409 ); }
        return true;
    }

    private static function valid_text( $text, $limit ) {
        if ( ! is_string( $text ) || strlen( $text ) > $limit * 4 || ! preg_match( '//u', $text )
            || preg_match_all( '/./us', $text ) > $limit || preg_match( '/^\s|\s$/u', $text ) ) { return false; }
        $unsafe = '/[<>\[\]\p{C}]|\{\{|\}\}/u';
        return ! preg_match( $unsafe, $text ) && ! preg_match( $unsafe, html_entity_decode( $text, ENT_QUOTES | ENT_HTML5, 'UTF-8' ) );
    }

    private static function valid_pair( $pair ) {
        return is_array( $pair ) && array_keys( $pair ) === array_keys( self::LIMITS )
            && self::valid_text( $pair['title'], self::LIMITS['title'] ) && self::valid_text( $pair['description'], self::LIMITS['description'] );
    }

    /** One protected, non-REST meta row owns both fields and one undo point.
     * A fresh token also survives restoring the initial empty pair, so an old
     * request cannot be replayed after an apply/undo cycle. */
    private static function decode( $raw ) {
        if ( ! is_string( $raw ) || strlen( $raw ) > 24576 ) { return null; }
        $record = json_decode( $raw, true );
        if ( ! is_array( $record ) || 1 !== ( $record['version'] ?? null ) || ! is_string( $record['token'] ?? null )
            || '' === $record['token'] || ! self::valid_pair( $record['pair'] ?? null ) || ! array_key_exists( 'previous', $record )
            || ( null !== $record['previous'] && ! self::valid_pair( $record['previous'] ) ) ) { return null; }
        return $record;
    }

    private static function snapshot( $id, $lock = false ) {
        global $wpdb;
        $post = $lock
            ? $wpdb->get_row( $wpdb->prepare( "SELECT ID, post_author, post_type, post_status, post_password, post_name, post_title, post_modified, post_modified_gmt FROM {$wpdb->posts} WHERE ID=%d FOR UPDATE", $id ), ARRAY_A )
            : $wpdb->get_row( $wpdb->prepare( "SELECT ID, post_author, post_type, post_status, post_password, post_name, post_title, post_modified, post_modified_gmt FROM {$wpdb->posts} WHERE ID=%d", $id ), ARRAY_A );
        if ( $wpdb->last_error ) { return self::error( 'storage_failed', 503 ); }
        if ( ! $post || ! self::published( (object) $post ) ) { return self::error( 'not_supported', 422 ); }
        $rows = $lock
            ? $wpdb->get_results( $wpdb->prepare( "SELECT meta_id, meta_key, meta_value FROM {$wpdb->postmeta} WHERE post_id=%d AND meta_key=%s FOR UPDATE", $id, self::META_KEY ), ARRAY_A )
            : $wpdb->get_results( $wpdb->prepare( "SELECT meta_id, meta_key, meta_value FROM {$wpdb->postmeta} WHERE post_id=%d AND meta_key=%s", $id, self::META_KEY ), ARRAY_A );
        if ( $wpdb->last_error || ! is_array( $rows ) ) { return self::error( 'storage_failed', 503 ); }
        $state = array( 'pair' => array( 'title' => '', 'description' => '' ), 'previous' => null );
        if ( $rows ) {
            if ( 1 !== count( $rows ) || self::META_KEY !== $rows[0]['meta_key'] ) { return self::error( 'ambiguous_data', 422 ); }
            $state = self::decode( $rows[0]['meta_value'] );
            if ( ! $state ) { return self::error( 'ambiguous_data', 422 ); }
        }
        $title_supported = (bool) current_theme_supports( 'title-tag' );
        return array(
            'revision' => hash( 'sha256', wp_json_encode( array( $post, $rows, $title_supported ) ) ),
            'post' => $post, 'row' => $rows[0] ?? null, 'pair' => $state['pair'], 'previous' => $state['previous'], 'titleSupported' => $title_supported,
        );
    }

    private static function dto( $state ) {
        return array(
            'revision' => $state['revision'], 'title' => $state['pair']['title'], 'description' => $state['pair']['description'],
            'canUndo' => null !== $state['previous'], 'titleSupported' => $state['titleSupported'],
        );
    }

    public static function read_state( $id ) {
        $allowed = self::allowed( $id );
        if ( is_wp_error( $allowed ) ) { return $allowed; }
        $state = self::snapshot( $id );
        return is_wp_error( $state ) ? $state : self::dto( $state );
    }

    public static function register() {
        register_rest_field( array( 'page', 'post' ), 'inrcy_native_seo', array(
            'get_callback' => function ( $object, $field, $request ) {
                if ( 'edit' !== $request->get_param( 'context' ) || empty( $object['id'] ) ) { return null; }
                $state = self::read_state( (int) $object['id'] );
                return is_wp_error( $state ) ? null : $state;
            },
            'schema' => array( 'type' => array( 'object', 'null' ), 'context' => array( 'edit' ), 'readonly' => true ),
        ) );
        register_rest_route( 'inrcy-elementor/v1', '/native-seo/(?P<id>[1-9][0-9]{0,14})', array(
            'methods' => 'POST', 'permission_callback' => function ( $request ) { return self::allowed( (int) $request->get_url_params()['id'], true ); },
            'callback' => array( __CLASS__, 'update' ),
        ) );
    }

    private static function transactional_storage() {
        global $wpdb;
        $tables = $wpdb->get_results( $wpdb->prepare( 'SHOW TABLE STATUS WHERE Name IN (%s,%s)', $wpdb->posts, $wpdb->postmeta ), ARRAY_A );
        if ( ! is_array( $tables ) || 2 !== count( $tables ) ) { return false; }
        $engines = array_map( 'strtolower', array_column( $tables, 'Engine', 'Name' ) );
        return 'innodb' === ( $engines[ $wpdb->posts ] ?? null ) && 'innodb' === ( $engines[ $wpdb->postmeta ] ?? null );
    }

    public static function update( $request ) {
        global $wpdb;
        $id = (int) $request->get_url_params()['id'];
        $allowed = self::allowed( $id, true );
        if ( is_wp_error( $allowed ) ) { return $allowed; }
        if ( strlen( $request->get_body() ) > 8192 ) { return self::error( 'request_limit', 413 ); }
        $input = $request->get_json_params();
        if ( ! is_array( $input ) || ! is_string( $input['revision'] ?? null ) || ! preg_match( '/^[a-f0-9]{64}$/D', $input['revision'] )
            || ! in_array( $input['operation'] ?? null, array( 'apply', 'undo' ), true )
            || array_diff( array_keys( $input ), array( 'revision', 'operation', 'title', 'description' ) ) ) { return self::error( 'invalid_request' ); }
        $apply = 'apply' === $input['operation'];
        $changes = array_intersect_key( $input, self::LIMITS );
        if ( $apply !== (bool) $changes ) { return self::error( 'invalid_request' ); }
        foreach ( $changes as $key => $value ) {
            if ( ! self::valid_text( $value, self::LIMITS[ $key ] ) ) { return self::error( 'invalid_text' ); }
        }
        if ( ! self::transactional_storage() || false === $wpdb->query( 'START TRANSACTION' ) ) { return self::error( 'storage_failed', 503 ); }
        $committed = false;
        try {
            // The post lock also serializes concurrent first-time inserts.
            $state = self::snapshot( $id, true );
            if ( is_wp_error( $state ) ) { return $state; }
            if ( ! hash_equals( $state['revision'], $input['revision'] ) || ( ! $apply && null === $state['previous'] ) ) { return self::error( 'conflict', 409 ); }
            $allowed = self::allowed( $id, true );
            if ( is_wp_error( $allowed ) ) { return $allowed; }
            if ( isset( $changes['title'] ) && ! $state['titleSupported'] ) { return self::error( 'not_supported', 422 ); }
            $next = $apply ? array_replace( $state['pair'], $changes ) : $state['previous'];
            if ( $next === $state['pair'] ) { return self::dto( $state ); }
            $raw = wp_json_encode( array( 'version' => 1, 'token' => wp_generate_uuid4(), 'pair' => $next, 'previous' => $apply ? $state['pair'] : null ) );
            if ( ! $raw ) { return self::error( 'write_failed', 500 ); }
            $row = $state['row'];
            $written = $row
                ? $wpdb->query( $wpdb->prepare( "UPDATE {$wpdb->postmeta} SET meta_value=%s WHERE meta_id=%d AND post_id=%d AND meta_key=%s AND BINARY meta_value=BINARY %s", $raw, (int) $row['meta_id'], $id, self::META_KEY, $row['meta_value'] ) )
                : $wpdb->insert( $wpdb->postmeta, array( 'post_id' => $id, 'meta_key' => self::META_KEY, 'meta_value' => $raw ), array( '%d', '%s', '%s' ) );
            if ( 1 !== $written ) { return self::error( 'write_failed', 500 ); }
            $verified = self::snapshot( $id, true );
            if ( is_wp_error( $verified ) || $verified['post'] !== $state['post'] || $verified['pair'] !== $next
                || ( $verified['row']['meta_value'] ?? null ) !== $raw || false === $wpdb->query( 'COMMIT' ) ) { return self::error( 'verification_failed', 500 ); }
            $committed = true;
        } catch ( Throwable $error ) {
            return self::error( 'write_failed', 500 );
        } finally {
            if ( ! $committed ) { $wpdb->query( 'ROLLBACK' ); }
        }
        clean_post_cache( $id );
        wp_cache_delete( $id, 'post_meta' );
        if ( function_exists( 'rocket_clean_post' ) ) { rocket_clean_post( $id ); }
        if ( function_exists( 'w3tc_flush_post' ) ) { w3tc_flush_post( $id ); }
        if ( function_exists( 'wpfc_clear_post_cache_by_id' ) ) { wpfc_clear_post_cache_by_id( $id ); }
        do_action( 'litespeed_purge_post', $id );
        $readback = self::read_state( $id );
        if ( is_wp_error( $readback ) || $readback['revision'] !== $verified['revision'] ) { return self::error( 'verification_failed', 500 ); }
        return $readback;
    }

    private static $front_id = 0;
    private static $pair = null;
    private static $head_level = 0;
    private static $interrupted = false;

    private static function front_page() {
        return ! is_admin() && ! ( defined( 'REST_REQUEST' ) && REST_REQUEST ) && ! wp_doing_ajax()
            && is_singular( array( 'page', 'post' ) ) && ! is_404() && ! is_feed() && ! is_embed()
            && ! is_preview() && ! is_customize_preview() && ! isset( $_GET['elementor-preview'] )
            && ! is_paged() && (int) get_query_var( 'page' ) <= 1;
    }

    public static function setup_front() {
        self::$front_id = 0;
        self::$pair = null;
        if ( ! self::front_page() || self::conflict() ) { return; }
        $id = (int) get_queried_object_id();
        if ( ! $id || ! self::published( get_post( $id ) ) ) { return; }
        $rows = get_post_meta( $id, self::META_KEY, false );
        if ( ! is_array( $rows ) || 1 !== count( $rows ) ) { return; }
        $record = self::decode( $rows[0] );
        if ( ! $record ) { return; }
        self::$front_id = $id;
        self::$pair = $record['pair'];
        if ( '' !== self::$pair['title'] && current_theme_supports( 'title-tag' ) ) {
            add_filter( 'pre_get_document_title', array( __CLASS__, 'document_title' ), PHP_INT_MAX );
        }
        if ( '' !== self::$pair['description'] && class_exists( 'WP_HTML_Tag_Processor' ) ) {
            add_action( 'wp_head', array( __CLASS__, 'observe_head' ), PHP_INT_MIN );
            add_action( 'wp_head', array( __CLASS__, 'description' ), PHP_INT_MAX );
        }
    }

    private static function active() {
        return self::$pair && self::$front_id === (int) get_queried_object_id() && self::front_page()
            && self::published( get_post( self::$front_id ) ) && ! self::conflict();
    }

    public static function document_title( $title ) {
        // Core returns pre_get_document_title directly without escaping it.
        return '' === $title && self::active() && current_theme_supports( 'title-tag' ) ? esc_html( self::$pair['title'] ) : $title;
    }

    private static function has_description( $html ) {
        if ( ! is_string( $html ) || strlen( $html ) > 2097152 ) { return true; }
        $tags = new WP_HTML_Tag_Processor( $html );
        while ( $tags->next_tag( 'meta' ) ) {
            if ( 'description' === strtolower( trim( (string) $tags->get_attribute( 'name' ) ) ) ) { return true; }
        }
        return $tags->paused_at_incomplete_token();
    }

    /** Observe only wp_head. Forward every byte unchanged, and leave the
     * existing head alone if a provider or a nested buffer interferes. */
    public static function observe_head() {
        if ( self::$head_level || ! self::active() || '' === self::$pair['description'] ) { return; }
        if ( ob_get_level() && self::has_description( ob_get_contents() ) ) { return; }
        self::$interrupted = false;
        if ( ob_start( static function ( $html, $phase ) {
            if ( $phase & PHP_OUTPUT_HANDLER_FINAL ) { self::$head_level = 0; }
            else { self::$interrupted = true; }
            return $html;
        } ) ) {
            self::$head_level = ob_get_level();
        }
    }

    public static function description() {
        if ( ! self::$head_level || self::$head_level !== ob_get_level() ) { return; }
        $html = ob_get_contents();
        if ( ! ob_end_flush() || self::$interrupted || ! self::active() || self::has_description( $html ) ) { return; }
        echo '<meta name="description" content="' . esc_attr( self::$pair['description'] ) . '">' . "\n";
    }
}
add_action( 'rest_api_init', array( 'INRCY_Native_SEO', 'register' ) );
add_action( 'wp', array( 'INRCY_Native_SEO', 'setup_front' ) );
