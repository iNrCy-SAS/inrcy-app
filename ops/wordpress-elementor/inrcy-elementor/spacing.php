<?php
/** Per-document Elementor overrides. Never writes to Elementor or the theme. */
if ( ! defined( 'ABSPATH' ) ) { exit; }

// Spacing and appearance share the same ownership, write and undo guards
// while keeping separate scopes, revisions, metadata rows and stylesheets.
trait INRCY_Widget_Overrides {
    abstract protected static function normalize( $value );
    abstract protected static function style_rule( $selector, $owner, $value, $kind );
    protected static function allowed_value( $value ) { return true; }

    private static function error( $code, $status = 400 ) {
        return new WP_Error( 'inrcy_' . self::ROUTE . '_' . $code, __( 'This widget change needs verification.', 'inrcy-site-companion' ), array( 'status' => $status ) );
    }

    private static function published( $post ) {
        return $post && in_array( $post->post_type, array( 'page', 'post' ), true ) && 'publish' === $post->post_status && '' === $post->post_password;
    }

    private static function allowed( $id, $type, $write ) {
        if ( ! is_user_logged_in() || ! current_user_can( 'edit_post', $id ) ) { return self::error( 'forbidden', 403 ); }
        $post = get_post( $id );
        if ( ! $post || $type !== $post->post_type ) { return self::error( 'not_found', 404 ); }
        $object = get_post_type_object( $type );
        if ( ! $object || ! current_user_can( $object->cap->publish_posts ) ) { return self::error( 'forbidden', 403 ); }
        if ( ! self::published( $post ) || ! did_action( 'elementor/loaded' ) ) { return self::error( 'not_supported', 422 ); }
        if ( $write && function_exists( 'wp_check_post_lock' ) && wp_check_post_lock( $id ) ) { return self::error( 'locked', 409 ); }
        return true;
    }

    public static function register() {
        foreach ( array( 'pages' => 'page', 'posts' => 'post' ) as $route => $type ) {
            $handlers = array();
            foreach ( array( 'GET', 'POST' ) as $method ) {
                $handlers[] = array(
                    'methods' => $method,
                    'permission_callback' => static function ( $request ) use ( $type, $method ) {
                        return self::allowed( (int) $request->get_url_params()['id'], $type, 'POST' === $method );
                    },
                    'callback' => static function ( $request ) use ( $type, $method ) {
                        $id = (int) $request->get_url_params()['id'];
                        $allowed = self::allowed( $id, $type, 'POST' === $method );
                        if ( is_wp_error( $allowed ) ) { return $allowed; }
                        if ( 'POST' === $method ) { return self::update( $id, $type, $request ); }
                        $state = self::snapshot( $id, $type );
                        return is_wp_error( $state ) ? $state : self::dto( $state );
                    },
                );
            }
            register_rest_route( 'inrcy-site/v1', '/' . $route . '/(?P<id>[1-9][0-9]{0,14})/' . self::ROUTE, $handlers );
        }
    }

    private static function valid_id( $id ) {
        return is_string( $id ) && preg_match( '/^[a-zA-Z0-9_-]{1,64}$/D', $id )
            && ! in_array( $id, array( '__proto__', 'constructor', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable',
                'toString', 'toLocaleString', 'valueOf', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__' ), true );
    }

    private static function text_fields( $kind ) {
        return match ( $kind ) {
            'heading', 'counter', 'star-rating' => array( 'title' ),
            'progress' => array( 'title', 'inner_text' ),
            'text-editor' => array( 'editor' ),
            'icon-box', 'image-box' => array( 'title_text', 'description_text' ),
            'button', 'icon-list', 'divider' => array( 'text' ),
            'testimonial' => array( 'testimonial_content', 'testimonial_name', 'testimonial_job' ),
            'alert' => array( 'alert_title', 'alert_description' ),
            'call-to-action' => array( 'title', 'description', 'button' ),
            'flip-box' => array( 'title_text_a', 'description_text_a', 'title_text_b', 'description_text_b', 'button_text' ),
            'accordion', 'tabs', 'toggle' => array( 'tab_title', 'tab_content' ),
            'testimonial-carousel', 'reviews' => array( 'content', 'name', 'title' ),
            'price-list' => array( 'title', 'description' ),
            'slides' => array( 'heading', 'description', 'button_text' ),
            default => array(),
        };
    }

    // Styles cover the whole widget. Refuse mixed static/dynamic content
    // even if the selected label happens to be static. Never rewrite links.
    private static function static_settings( $settings ) {
        if ( ! is_object( $settings ) || ! empty( (array) ( $settings->__dynamic__ ?? null ) ) ) { return false; }
        foreach ( array( 'link', 'button_link', 'testimonial_link', 'title_link' ) as $key ) {
            if ( isset( $settings->__globals__->$key ) ) { return false; }
            if ( ! isset( $settings->$key ) ) { continue; }
            $link = $settings->$key;
            if ( is_object( $link ) && ( ! empty( (array) ( $link->__dynamic__ ?? null ) ) || isset( $link->__globals__->url ) ) ) { return false; }
            $url = is_object( $link ) ? ( $link->url ?? '' ) : $link;
            if ( ! is_string( $url ) || strlen( $url ) > 4096 || preg_match( '/[\x00-\x1f<>\[\]{}]|^#elementor-action/i', $url )
                || ( '' !== $url && ! preg_match( '~^(?:https?://|mailto:|tel:|[#/?]|\.{1,2}/|[\w.%\~-]+(?:[/?#]|$))~iD', $url ) ) ) { return false; }
        }
        return true;
    }

    private static function static_text( $kind, $settings ) {
        $fields = self::text_fields( $kind );
        if ( ! $fields || ! self::static_settings( $settings ) ) { return false; }
        if ( 'divider' === $kind && ( 'line_text' !== ( $settings->look ?? '' ) || isset( $settings->__globals__->look ) ) ) { return false; }
        $list = match ( $kind ) {
            'icon-list' => 'icon_list',
            'tabs', 'accordion', 'toggle' => 'tabs',
            'testimonial-carousel', 'reviews', 'slides' => 'slides',
            'price-list' => 'price_list',
            default => null,
        };
        $rows = null === $list ? array( $settings ) : ( $settings->$list ?? null );
        if ( ! is_array( $rows ) || ! $rows || count( $rows ) > 100 || ( $list && isset( $settings->__globals__->$list ) ) ) { return false; }
        $seen = array();
        $visible = false;
        foreach ( $rows as $row ) {
            if ( $list ) {
                if ( ! self::static_settings( $row ) || ! self::valid_id( $row->_id ?? null )
                    || strlen( $row->_id ) > 32 || isset( $seen[ $row->_id ] ) ) { return false; }
                $seen[ $row->_id ] = true;
            }
            foreach ( $fields as $field ) {
                if ( isset( $row->__globals__->$field ) || isset( $settings->__globals__->$field ) ) { return false; }
                if ( ! property_exists( $row, $field ) ) { continue; }
                $text = $row->$field;
                if ( ! is_string( $text ) || strlen( $text ) > 262144
                    || preg_match( '/[\[\]]|\{\{|\}\}|<\s*(?:script|iframe|form|template|style|object|embed|svg)\b|<[^>]*\s(?:on\w+\s*=|href\s*=\s*["\x27]?\s*(?:data|javascript):)/i', $text ) ) { return false; }
                if ( '' !== trim( wp_strip_all_tags( $text, true ) ) ) { $visible = true; }
            }
        }
        return $visible;
    }

    /** Re-check widget ownership, static content and unique IDs on every
     * operation, including front-end rendering after outside editor changes. */
    private static function widgets( $raw ) {
        if ( ! is_string( $raw ) || '' === $raw || strlen( $raw ) > 2097152 ) { return null; }
        $data = json_decode( $raw, false, 96 );
        $seen = array();
        $widgets = array();
        $walk = static function ( $nodes, $locked ) use ( &$walk, &$seen, &$widgets ) {
            if ( ! is_array( $nodes ) ) { return false; }
            foreach ( $nodes as $node ) {
                $id = $node->id ?? null;
                if ( ! self::valid_id( $id ) || isset( $seen[ $id ] ) || count( $seen ) >= 10000 ) { return false; }
                $seen[ $id ] = true;
                $settings = $node->settings ?? null;
                $kind = $node->widgetType ?? '';
                $blocked = $locked || ! empty( $node->isLocked ) || ! empty( $settings->_elementor_lock )
                    || in_array( $kind, array( 'template', 'global', 'loop-grid', 'loop-carousel' ), true );
                $is_widget = 'widget' === ( $node->elType ?? null );
                if ( ! $blocked && $is_widget && empty( $node->elements ) && self::static_text( $kind, $settings ) ) {
                    $widgets[ $id ] = $kind;
                }
                if ( isset( $node->elements ) && ! $walk( $node->elements, $blocked || $is_widget ) ) { return false; }
            }
            return true;
        };
        return $walk( $data, false ) ? $widgets : null;
    }

    private static function valid_items( $items ) {
        if ( ! is_array( $items ) || count( $items ) > self::MAX_ITEMS ) { return false; }
        foreach ( $items as $id => $row ) {
            if ( ! self::valid_id( (string) $id ) || ! is_array( $row ) || 2 !== count( $row )
                || ! self::text_fields( $row['type'] ?? null )
                || ! isset( $row[ self::FIELD ] ) || self::normalize( $row[ self::FIELD ] ) !== $row[ self::FIELD ] ) { return false; }
        }
        return true;
    }

    private static function decode( $raw ) {
        if ( ! is_string( $raw ) || strlen( $raw ) > 65536 ) { return null; }
        $record = json_decode( $raw, true );
        if ( ! is_array( $record ) || 1 !== ( $record['version'] ?? null ) || ! is_string( $record['nonce'] ?? null )
            || ! is_string( $record['source'] ?? null ) || ! self::valid_items( $record['items'] ?? null )
            || ! array_key_exists( 'previous', $record ) || ( null !== $record['previous'] && ! self::valid_items( $record['previous'] ) ) ) { return null; }
        return $record;
    }

    private static function visible( $items, $widgets ) {
        $values = array();
        foreach ( $items as $widget => $row ) {
            if ( ( $widgets[ $widget ] ?? null ) === $row['type'] ) { $values[ $widget ] = $row[ self::FIELD ]; }
        }
        return $values;
    }

    private static function snapshot( $id, $type, $lock = false ) {
        global $wpdb;
        $post = $lock
            ? $wpdb->get_row( $wpdb->prepare( "SELECT ID, post_author, post_type, post_status, post_password, post_modified_gmt FROM {$wpdb->posts} WHERE ID=%d FOR UPDATE", $id ), ARRAY_A )
            : $wpdb->get_row( $wpdb->prepare( "SELECT ID, post_author, post_type, post_status, post_password, post_modified_gmt FROM {$wpdb->posts} WHERE ID=%d", $id ), ARRAY_A );
        if ( $wpdb->last_error ) { return self::error( 'storage_failed', 503 ); }
        if ( ! $post || $post['post_type'] !== $type || ! self::published( (object) $post ) ) { return self::error( 'not_supported', 422 ); }
        $rows = $lock
            ? $wpdb->get_results( $wpdb->prepare( "SELECT meta_id, meta_key, meta_value FROM {$wpdb->postmeta} WHERE post_id=%d AND meta_key IN ('_elementor_edit_mode','_elementor_data',%s) ORDER BY meta_id FOR UPDATE", $id, self::KEY ), ARRAY_A )
            : $wpdb->get_results( $wpdb->prepare( "SELECT meta_id, meta_key, meta_value FROM {$wpdb->postmeta} WHERE post_id=%d AND meta_key IN ('_elementor_edit_mode','_elementor_data',%s) ORDER BY meta_id", $id, self::KEY ), ARRAY_A );
        if ( ! is_array( $rows ) || $wpdb->last_error ) { return self::error( 'storage_failed', 503 ); }
        $meta = array();
        foreach ( $rows as $row ) {
            if ( isset( $meta[ $row['meta_key'] ] ) ) { return self::error( 'not_supported', 422 ); }
            $meta[ $row['meta_key'] ] = $row;
        }
        if ( 'builder' !== ( $meta['_elementor_edit_mode']['meta_value'] ?? null ) ) { return self::error( 'not_supported', 422 ); }
        $widgets = self::widgets( $meta['_elementor_data']['meta_value'] ?? null );
        if ( null === $widgets ) { return self::error( 'not_supported', 422 ); }
        $stored = $meta[ self::KEY ] ?? null;
        unset( $meta[ self::KEY ] );
        $source = hash( 'sha256', serialize( array( get_current_blog_id(), $post, $meta ) ) );
        $record = $stored ? self::decode( $stored['meta_value'] ) : array( 'items' => array(), 'previous' => null, 'source' => null );
        if ( ! $record ) { return self::error( 'not_supported', 422 ); }
        return array(
            'revision' => hash( 'sha256', serialize( array( self::KEY, $source, $stored ) ) ), 'source' => $source, 'widgets' => $widgets,
            'stored' => $stored, 'items' => $record['items'], 'previous' => $record['source'] === $source ? $record['previous'] : null,
        );
    }

    private static function dto( $state ) {
        return array( 'version' => 1, 'revision' => $state['revision'],
            'values' => (object) self::visible( $state['items'], $state['widgets'] ), 'canUndo' => null !== $state['previous'] );
    }

    private static function transactional() {
        global $wpdb;
        $tables = $wpdb->get_results( $wpdb->prepare( 'SHOW TABLE STATUS WHERE Name IN (%s,%s)', $wpdb->posts, $wpdb->postmeta ), ARRAY_A );
        if ( ! is_array( $tables ) || 2 !== count( $tables ) ) { return false; }
        $engines = array_map( 'strtolower', array_column( $tables, 'Engine', 'Name' ) );
        return 'innodb' === ( $engines[ $wpdb->posts ] ?? null ) && 'innodb' === ( $engines[ $wpdb->postmeta ] ?? null );
    }

    private static function update( $id, $type, $request ) {
        global $wpdb;
        if ( strlen( $request->get_body() ) > 2048 ) { return self::error( 'request_limit', 413 ); }
        $input = $request->get_json_params();
        if ( ! is_array( $input ) || true !== ( $input['confirm'] ?? null ) || ! is_string( $input['revision'] ?? null )
            || ! preg_match( '/^[a-f0-9]{64}$/D', $input['revision'] ) ) { return self::error( 'invalid_request' ); }
        $undo = true === ( $input['undo'] ?? null );
        $widget = $input['widget'] ?? null;
        $raw_value = $input[ self::FIELD ] ?? null;
        $value = self::normalize( $raw_value );
        if ( $undo ? 3 !== count( $input ) : ( 4 !== count( $input ) || ! self::valid_id( $widget )
            || ! array_key_exists( self::FIELD, $input ) || ( self::RESET !== $raw_value && ( null === $value || ! self::allowed_value( $value ) ) ) ) ) { return self::error( 'invalid_request' ); }
        if ( ! self::transactional() || false === $wpdb->query( 'START TRANSACTION' ) ) { return self::error( 'storage_failed', 503 ); }
        $committed = false;
        try {
            $state = self::snapshot( $id, $type, true );
            if ( is_wp_error( $state ) ) { return $state; }
            if ( ! hash_equals( $state['revision'], $input['revision'] ) || ( $undo && null === $state['previous'] ) ) { return self::error( 'conflict', 409 ); }
            $allowed = self::allowed( $id, $type, true );
            if ( is_wp_error( $allowed ) ) { return $allowed; }
            $items = $state['items'];
            if ( $undo ) { $items = $state['previous']; }
            else {
                if ( ! isset( $state['widgets'][ $widget ] ) ) { return self::error( 'invalid_widget', 422 ); }
                if ( self::RESET === $raw_value ) { unset( $items[ $widget ] ); }
                else { $items[ $widget ] = array( 'type' => $state['widgets'][ $widget ], self::FIELD => $value ); }
            }
            if ( $items === $state['items'] ) { return self::error( 'conflict', 409 ); }
            if ( ! self::valid_items( $items ) ) { return self::error( 'invalid_widget', 422 ); }
            $raw = wp_json_encode( array( 'version' => 1, 'source' => $state['source'], 'nonce' => wp_generate_uuid4(),
                'items' => $items, 'previous' => $undo ? null : $state['items'] ) );
            if ( ! $raw ) { return self::error( 'write_failed', 500 ); }
            $row = $state['stored'];
            $saved = $row
                ? $wpdb->query( $wpdb->prepare( "UPDATE {$wpdb->postmeta} SET meta_value=%s WHERE meta_id=%d AND post_id=%d AND meta_key=%s AND BINARY meta_value=BINARY %s", $raw, (int) $row['meta_id'], $id, self::KEY, $row['meta_value'] ) )
                : $wpdb->insert( $wpdb->postmeta, array( 'post_id' => $id, 'meta_key' => self::KEY, 'meta_value' => $raw ), array( '%d', '%s', '%s' ) );
            if ( 1 !== $saved ) { return self::error( 'write_failed', 500 ); }
            $verified = self::snapshot( $id, $type, true );
            if ( is_wp_error( $verified ) || $verified['source'] !== $state['source'] || $verified['items'] !== $items
                || ( $verified['stored']['meta_value'] ?? null ) !== $raw || false === $wpdb->query( 'COMMIT' ) ) { return self::error( 'verification_failed', 500 ); }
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
        $readback = self::snapshot( $id, $type );
        if ( is_wp_error( $readback ) || $readback['revision'] !== $verified['revision'] ) { return self::error( 'verification_failed', 500 ); }
        return self::dto( $readback );
    }

    public static function enqueue() {
        if ( ! did_action( 'elementor/loaded' ) || is_admin() || wp_doing_ajax() || ( defined( 'REST_REQUEST' ) && REST_REQUEST )
            || ! is_singular( array( 'page', 'post' ) ) || is_preview() || is_customize_preview() || is_feed() || is_embed()
            || is_404() || isset( $_GET['elementor-preview'] ) ) { return; }
        $id = (int) get_queried_object_id();
        if ( ! $id || ! self::published( get_post( $id ) ) ) { return; }
        $rows = get_post_meta( $id, self::KEY, false );
        if ( ! is_array( $rows ) || 1 !== count( $rows ) ) { return; }
        $record = self::decode( $rows[0] );
        if ( ! $record || ! $record['items'] || array( 'builder' ) !== get_post_meta( $id, '_elementor_edit_mode', false ) ) { return; }
        $data = get_post_meta( $id, '_elementor_data', false );
        if ( ! is_array( $data ) || 1 !== count( $data ) ) { return; }
        $widgets = self::widgets( $data[0] );
        if ( ! $widgets ) { return; }
        $css = '';
        $owner = '[data-elementor-id="' . $id . '"]';
        foreach ( self::visible( $record['items'], $widgets ) as $widget => $value ) {
            // Exclude other Elementor documents embedded under this owner.
            $selector = $owner . ' .elementor-widget[data-id="' . $widget . '"]:not(' . $owner . ' [data-elementor-id] *)';
            if ( ! in_array( $widgets[ $widget ], array( 'heading', 'text-editor', 'icon-box', 'image-box' ), true ) ) {
                $selector .= '.elementor-widget-' . $widgets[ $widget ] . ':not([data-elementor-id],' . $owner . ' .elementor-widget .elementor-widget)';
            }
            $css .= self::style_rule( $selector, $owner, $value, $widgets[ $widget ] );
        }
        if ( '' === $css ) { return; }
        $handle = 'inrcy-elementor-' . self::ROUTE;
        wp_register_style( $handle, false, array(), '1.1.0' );
        wp_enqueue_style( $handle );
        wp_add_inline_style( $handle, $css );
    }
}

final class INRCY_Spacing {
    use INRCY_Widget_Overrides;

    const KEY = '_inrcy_spacing_v1';
    const ROUTE = 'spacing';
    const FIELD = 'gap';
    const RESET = 0;
    const GAPS = array( 8, 16, 24, 32, 48, 64 );
    const MAX_ITEMS = 100;

    protected static function normalize( $value ) {
        return in_array( $value, self::GAPS, true ) ? $value : null;
    }

    protected static function style_rule( $selector, $owner, $value, $kind ) {
        // A negative top margin on the immediately following widget can
        // otherwise pull it back over the heading even with a large gap.
        return $selector . '{margin-bottom:' . $value . 'px!important;margin-block-end:' . $value . 'px!important;height:auto!important;max-height:none!important}'
            . $selector . '>.elementor-widget-container{height:auto!important;max-height:none!important}'
            . $selector . '+.elementor-widget:not([data-elementor-id]){margin-top:0!important;margin-block-start:0!important}';
    }
}
add_action( 'rest_api_init', array( 'INRCY_Spacing', 'register' ) );
add_action( 'wp_enqueue_scripts', array( 'INRCY_Spacing', 'enqueue' ), PHP_INT_MAX );
