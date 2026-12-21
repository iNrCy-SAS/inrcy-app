<?php
/** Reversible page transitions only. The page ID always comes from the route. */
if ( ! defined( 'ABSPATH' ) ) { exit; }

final class INRCY_Page_Trash {
    private static function error( $code, $status ) {
        return new WP_Error( 'inrcy_page_trash_' . $code, __( 'This page change needs verification.', 'inrcy-site-companion' ), array( 'status' => $status ) );
    }

    public static function register() {
        $handlers = array();
        foreach ( array( 'GET', 'POST' ) as $method ) {
            $handlers[] = array(
                'methods' => $method,
                'permission_callback' => static function ( $request ) {
                    return self::allowed( (int) $request->get_url_params()['id'] );
                },
                'callback' => static function ( $request ) use ( $method ) {
                    $id = (int) $request->get_url_params()['id'];
                    if ( 'GET' === $method ) { return self::state( $id ); }
                    return self::update( $id, $request->get_json_params() );
                },
            );
        }
        register_rest_route( 'inrcy-elementor/v1', '/pages/(?P<id>[1-9][0-9]{0,14})/trash', $handlers );
    }

    private static function allowed( $id ) {
        if ( $id < 1 || ! is_user_logged_in() || ! current_user_can( 'edit_pages' ) || ! current_user_can( 'delete_pages' )
            || ! current_user_can( 'edit_post', $id ) || ! current_user_can( 'delete_post', $id ) ) {
            return self::error( 'forbidden', 403 );
        }
        $post = get_post( $id );
        if ( ! $post || (int) $post->ID !== $id || 'page' !== $post->post_type ) { return self::error( 'not_found', 404 ); }
        if ( ! in_array( $post->post_status, array( 'publish', 'draft', 'trash' ), true ) || '' !== $post->post_password ) {
            return self::error( 'protected', 422 );
        }
        // Core delegates to permanent deletion when trash retention is off.
        // Even installations with a custom trash filter must have retention.
        if ( ! defined( 'EMPTY_TRASH_DAYS' ) || (int) EMPTY_TRASH_DAYS < 1 ) { return self::error( 'disabled', 422 ); }
        foreach ( array( 'page_on_front', 'page_for_posts', 'wp_page_for_privacy_policy' ) as $option ) {
            if ( $id === (int) get_option( $option ) ) { return self::error( 'protected', 422 ); }
        }
        foreach ( array( 'shop', 'cart', 'checkout', 'myaccount', 'terms' ) as $role ) {
            if ( $id === (int) get_option( 'woocommerce_' . $role . '_page_id' )
                || ( function_exists( 'wc_get_page_id' ) && $id === (int) wc_get_page_id( $role ) ) ) {
                return self::error( 'protected', 422 );
            }
        }
        return true;
    }

    private static function state( $id ) {
        global $wpdb;
        $allowed = self::allowed( $id );
        if ( is_wp_error( $allowed ) ) { return $allowed; }
        $post = get_post( $id );
        // Each trash cycle gets new metadata IDs, even when a page is restored
        // and trashed again in the same second. Reject incomplete or duplicate data.
        $cycle = $wpdb->get_results( $wpdb->prepare(
            "SELECT meta_id, meta_key, meta_value FROM {$wpdb->postmeta} WHERE post_id=%d AND meta_key IN ('_wp_trash_meta_status','_wp_trash_meta_time') ORDER BY meta_id",
            $id
        ), ARRAY_A );
        if ( ! is_array( $cycle ) || $wpdb->last_error ) { return self::error( 'storage', 503 ); }
        $meta = array_column( $cycle, 'meta_value', 'meta_key' );
        if ( 'trash' === $post->post_status ) {
            if ( 2 !== count( $cycle ) || ! in_array( $meta['_wp_trash_meta_status'] ?? '', array( 'publish', 'draft' ), true )
                || (int) ( $meta['_wp_trash_meta_time'] ?? 0 ) < 1 ) { return self::error( 'protected', 422 ); }
        } elseif ( $cycle ) { return self::error( 'conflict', 409 ); }

        // WordPress may rewrite the slug and modification time during trash.
        // They are part of the revision, not the content preservation check.
        $fingerprint = hash( 'sha256', serialize( array(
            $id, $post->post_author, $post->post_parent, $post->post_title, $post->post_content, $post->post_excerpt,
            get_post_meta( $id, '_elementor_data', false ), get_post_meta( $id, '_wp_page_template', false ),
        ) ) );
        $revision = hash( 'sha256', serialize( array(
            $fingerprint, $post->post_name, $post->post_modified_gmt, $post->post_status, $cycle,
        ) ) );
        return array( 'ok' => true, 'id' => $id, 'status' => $post->post_status, 'revision' => $revision, 'fingerprint' => $fingerprint );
    }

    private static function restore_draft( $id ) {
        // Older sites may have opted in to restoring the original publication
        // status. This operation never authorizes publishing a page.
        $draft = static function ( $status, $post_id ) use ( $id ) {
            return $id === (int) $post_id ? 'draft' : $status;
        };
        add_filter( 'wp_untrash_post_status', $draft, PHP_INT_MAX, 2 );
        try { return wp_untrash_post( $id ); }
        finally { remove_filter( 'wp_untrash_post_status', $draft, PHP_INT_MAX ); }
    }

    private static function update( $id, $input ) {
        if ( ! is_array( $input ) || true !== ( $input['confirm'] ?? false )
            || ! in_array( $input['operation'] ?? '', array( 'trash', 'restore' ), true )
            || ! is_string( $input['revision'] ?? null ) || ! preg_match( '/^[a-f0-9]{64}$/D', $input['revision'] )
            || array_diff( array_keys( $input ), array( 'operation', 'confirm', 'revision' ) ) ) {
            return self::error( 'invalid', 400 );
        }
        $allowed = self::allowed( $id );
        if ( is_wp_error( $allowed ) ) { return $allowed; }
        if ( ! function_exists( 'wp_check_post_lock' ) ) { require_once ABSPATH . 'wp-admin/includes/post.php'; }
        $lock = 'inrcy_page_trash_guard_' . $id;
        if ( (int) get_option( $lock, PHP_INT_MAX ) < time() - 120 ) { delete_option( $lock ); }
        if ( ! add_option( $lock, time(), '', false ) ) { return self::error( 'busy', 409 ); }
        try {
            wp_cache_delete( $id, 'posts' );
            wp_cache_delete( $id, 'post_meta' );
            $before = self::state( $id );
            if ( is_wp_error( $before ) ) { return $before; }
            $trash = 'trash' === $input['operation'];
            if ( wp_check_post_lock( $id ) || $before['revision'] !== $input['revision'] || $trash === ( 'trash' === $before['status'] ) ) {
                return self::error( 'conflict', 409 );
            }
            $saved = $trash ? wp_trash_post( $id ) : self::restore_draft( $id );
            wp_cache_delete( $id, 'posts' );
            wp_cache_delete( $id, 'post_meta' );
            $after = self::state( $id );
            if ( ! $saved || is_wp_error( $saved ) || is_wp_error( $after ) || (int) $saved->ID !== $id
                || $after['status'] !== ( $trash ? 'trash' : 'draft' ) || $after['fingerprint'] !== $before['fingerprint']
                || $after['revision'] === $before['revision'] ) {
                return self::error( 'verification_failed', 500 );
            }
            return $after;
        } finally { delete_option( $lock ); }
    }
}
add_action( 'rest_api_init', array( 'INRCY_Page_Trash', 'register' ) );
