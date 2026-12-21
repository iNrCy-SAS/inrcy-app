<?php
/**
 * Presentation layer. No remote resources, code, templates or CSS inputs.
 */
if ( ! defined( 'ABSPATH' ) ) { exit; }

final class INRCY_Design {
    private static function config() {
        static $config = null;
        if ( null === $config ) {
            $config = json_decode( file_get_contents( __DIR__ . '/design.json' ), true );
        }
        return $config;
    }

    private static function luminance( $hex ) {
        $result = 0;
        foreach ( array( 0.2126, 0.7152, 0.0722 ) as $index => $weight ) {
            $x = hexdec( substr( $hex, 1 + 2 * $index, 2 ) ) / 255;
            $result += $weight * ( $x <= 0.04045 ? $x / 12.92 : pow( ( $x + 0.055 ) / 1.055, 2.4 ) );
        }
        return $result;
    }

    public static function valid( $value ) {
        $options = self::config()['options'];
        if ( ! is_array( $value ) || count( $value ) !== 3 + count( $options ) ) { return false; }
        foreach ( array( 'paper', 'ink', 'accent' ) as $name ) {
            if ( ! isset( $value[ $name ] ) || ! is_string( $value[ $name ] ) || ! preg_match( '/^#[a-fA-F0-9]{6}$/D', $value[ $name ] ) ) { return false; }
        }
        $paper = self::luminance( $value['paper'] );
        foreach ( array( 'ink', 'accent' ) as $name ) {
            $color = self::luminance( $value[ $name ] );
            if ( ( max( $paper, $color ) + 0.05 ) / ( min( $paper, $color ) + 0.05 ) < 4.5 ) { return false; }
        }
        foreach ( $options as $name => $map ) {
            if ( ! isset( $value[ $name ] ) || ! is_string( $value[ $name ] ) || ! isset( $map[ $value[ $name ] ] ) ) { return false; }
        }
        return true;
    }

    public static function css( $design, $renderer = 1 ) {
        if ( ! self::valid( $design ) ) { return ''; }
        $tokens = array();
        foreach ( array( 'paper', 'ink', 'accent' ) as $name ) { $tokens[ '%%' . $name . '%%' ] = $design[ $name ]; }
        foreach ( self::config()['options'] as $name => $map ) { $tokens[ '%%' . $name . '%%' ] = $map[ $design[ $name ] ]; }
        $tokens['%%label%%'] = 'solid' === $design['button'] ? 'var(--inr-paper)' : 'var(--inr-accent)';
        return strtr( self::config()[2 === $renderer ? 'builderCss' : 'css'], $tokens );
    }

    private static function key( $id ) { return 'inrcy_design_v1_' . (int) $id; }
    private static function slot( $id ) {
        $stored = get_option( self::key( $id ), array() );
        return array(
            'revision' => hash( 'sha256', wp_json_encode( array( $id, $stored, 2 ) ) ),
            'current'  => $stored['current'] ?? null,
            'previous' => $stored['previous'] ?? null,
            'currentRenderer'  => $stored['currentRenderer'] ?? 1,
            'previousRenderer' => $stored['previousRenderer'] ?? 1,
            'canUndo'  => ! empty( $stored['canUndo'] ),
        );
    }

    public static function enqueue() {
        if ( is_admin() || is_feed() || is_embed() || is_customize_preview() ||
            ( function_exists( 'is_checkout' ) && is_checkout() ) || ( function_exists( 'is_cart' ) && is_cart() ) ) { return; }
        $local = is_singular( array( 'page', 'post' ) ) ? get_option( self::key( get_queried_object_id() ), array() ) : array();
        $slot = isset( $local['current'] ) ? $local : get_option( self::key( 0 ), array() );
        if ( empty( $slot['current'] ) ) { return; }
        $css = self::css( $slot['current'], $slot['currentRenderer'] ?? 1 );
        if ( '' === $css ) { return; }
        wp_register_style( 'inrcy-design', false, array(), '1.2.0' );
        wp_enqueue_style( 'inrcy-design' );
        wp_add_inline_style( 'inrcy-design', $css );
    }

    private static function allowed( $id, $scope ) {
        $post = get_post( $id );
        return $post && 'publish' === $post->post_status && current_user_can( 'edit_post', $id )
            && current_user_can( 'page' === $post->post_type ? 'publish_pages' : 'publish_posts' )
            && ( 'page' === $scope || ( 'site' === $scope && current_user_can( 'edit_theme_options' ) ) );
    }
    public static function state( $id ) {
        return array(
            'version' => 1, 'renderer' => 2, 'page' => self::slot( $id ), 'site' => self::slot( 0 ),
            'canPage' => self::allowed( $id, 'page' ), 'canSite' => self::allowed( $id, 'site' ),
        );
    }
    public static function register() {
        register_rest_field( array( 'page', 'post' ), 'inrcy_design', array(
            'get_callback' => function ( $object, $field, $request ) {
                if ( 'edit' !== $request->get_param( 'context' ) || ! isset( $object['id'] ) || ! current_user_can( 'edit_post', $object['id'] ) ) { return null; }
                return self::state( (int) $object['id'] );
            },
            'schema' => array( 'type' => array( 'object', 'null' ), 'context' => array( 'edit' ), 'readonly' => true ),
        ) );
        foreach ( array( 'pages' => 'page', 'posts' => 'post' ) as $kind => $type ) {
            register_rest_route( 'inrcy-elementor/v1', '/' . $kind . '/(?P<id>[1-9][0-9]{0,14})/design', array(
                'methods' => 'POST',
                'permission_callback' => function ( $request ) use ( $type ) {
                    $id = (int) $request->get_url_params()['id'];
                    return get_post_type( $id ) === $type && self::allowed( $id, $request->get_json_params()['scope'] ?? '' );
                },
                'callback' => array( __CLASS__, 'update' ),
            ) );
        }
    }

    public static function update( $request ) {
        $id = (int) $request->get_url_params()['id'];
        $input = $request->get_json_params();
        $scope = $input['scope'] ?? '';
        if ( ! self::allowed( $id, $scope ) ) { return INRCY_Elementor::error( 'forbidden', 403 ); }
        $op = $input['operation'] ?? '';
        if ( ! in_array( $op, array( 'apply', 'undo', 'reset' ), true ) || ( 'apply' === $op && ! self::valid( $input['design'] ?? null ) )
            || ( array_key_exists( 'renderer', $input ) && ( 'apply' !== $op || 2 !== $input['renderer'] ) )
            || true !== ( $input['confirm'] ?? false ) || array_diff( array_keys( $input ), array( 'operation', 'scope', 'design', 'pageRevision', 'siteRevision', 'confirm', 'renderer' ) ) ) {
            return INRCY_Elementor::error( 'invalid_design' );
        }
        $lock = 'inrcy_design_guard';
        if ( (int) get_option( $lock, PHP_INT_MAX ) < time() - 120 ) { delete_option( $lock ); }
        if ( ! add_option( $lock, time(), '', false ) ) { return INRCY_Elementor::error( 'busy', 409 ); }
        try {
            // Refresh both scopes inside the lock, including this request's option cache.
            wp_cache_delete( self::key( $id ), 'options' );
            wp_cache_delete( self::key( 0 ), 'options' );
            wp_cache_delete( 'notoptions', 'options' );
            $state = self::state( $id );
            $slot = $state[ $scope ];
            if ( ( $input['pageRevision'] ?? '' ) !== $state['page']['revision'] || ( $input['siteRevision'] ?? '' ) !== $state['site']['revision']
                || ( 'undo' === $op && ! $slot['canUndo'] ) || ( 'site' === $scope && $state['page']['current'] ) ) {
                return INRCY_Elementor::error( 'conflict', 409 );
            }
            $next = 'apply' === $op ? $input['design'] : ( 'undo' === $op ? $slot['previous'] : null );
            // Existing designs and submissions from older apps keep their original stylesheet.
            $renderer = 'apply' === $op ? ( $input['renderer'] ?? 1 ) : ( 'undo' === $op ? $slot['previousRenderer'] : 1 );
            if ( $next === $slot['current'] ) { return INRCY_Elementor::error( 'unchanged', 409 ); }
            $key = self::key( 'site' === $scope ? 0 : $id );
            $stored = array( 'current' => $next, 'previous' => $slot['current'], 'canUndo' => true, 'version' => wp_generate_uuid4(),
                'currentRenderer' => $renderer, 'previousRenderer' => $slot['currentRenderer'] );
            if ( ! update_option( $key, $stored, false ) || get_option( $key ) !== $stored ) { return INRCY_Elementor::error( 'write_failed', 500 ); }
            clean_post_cache( $id );
            do_action( 'inrcy_design_updated', $scope, $id );
            return array( 'ok' => true, 'id' => $id, 'revision' => self::state( $id )[ $scope ]['revision'] );
        } finally {
            delete_option( $lock );
        }
    }
}
add_action( 'wp_enqueue_scripts', array( 'INRCY_Design', 'enqueue' ), 1000 );
add_action( 'rest_api_init', array( 'INRCY_Design', 'register' ) );
