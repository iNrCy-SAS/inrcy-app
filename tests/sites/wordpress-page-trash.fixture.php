<?php
// Simulate core through its public hooks and the companion's actual REST callbacks.
$scenario = $argv[1];
define( 'ABSPATH', __DIR__ . '/' );
define( 'ARRAY_A', 'ARRAY_A' );
define( 'EMPTY_TRASH_DAYS', 'disabled' === $scenario ? 0 : 30 );
class WP_Error {
    public function __construct( public $code, public $message, public $data ) {}
}
class Request {
    public function __construct( public $json = null ) {}
    public function get_json_params() { return $this->json; }
    public function get_url_params() { return array( 'id' => '12' ); }
}
function check( $ok ) {
    if ( ! $ok ) { throw new Exception( 'Check failed at line ' . debug_backtrace( DEBUG_BACKTRACE_IGNORE_ARGS, 1 )[0]['line'] ); }
}
function __( $text ) { return $text; }
function is_wp_error( $value ) { return $value instanceof WP_Error; }
function add_action( $hook, $handler ) { check( 'rest_api_init' === $hook ); $handler(); }
function register_rest_route( $namespace, $path, $handlers ) {
    check( 'inrcy-elementor/v1/pages/(?P<id>[1-9][0-9]{0,14})/trash' === $namespace . $path );
    foreach ( $handlers as $handler ) { $GLOBALS['routes'][ $handler['methods'] ] = $handler; }
}
function is_user_logged_in() { return $GLOBALS['logged_in']; }
function current_user_can( $cap, $id = null ) {
    check( in_array( $cap, array( 'edit_post', 'delete_post' ), true ) ? 12 === $id : null === $id );
    return $cap !== $GLOBALS['blocked'];
}
function get_post( $id ) { check( 12 === $id ); return clone $GLOBALS['post']; }
function get_post_meta( $id, $key ) { check( 12 === $id ); return $GLOBALS['meta'][ $key ] ?? array(); }
function wp_cache_delete( $id, $group ) { check( 12 === $id && in_array( $group, array( 'posts', 'post_meta' ), true ) ); }
function get_option( $key, $default = false ) { return $GLOBALS['options'][ $key ] ?? $default; }
function add_option( $key, $value ) {
    if ( isset( $GLOBALS['options'][ $key ] ) ) { return false; }
    $GLOBALS['options'][ $key ] = $value;
    return true;
}
function delete_option( $key ) { unset( $GLOBALS['options'][ $key ] ); }
function wc_get_page_id( $role ) { return $GLOBALS['woo'] === $role ? 12 : -1; }
function wp_check_post_lock( $id ) { check( 12 === $id ); return $GLOBALS['locked']; }
function add_filter( $hook, $fn, $priority, $count ) {
    check( 'wp_untrash_post_status' === $hook && PHP_INT_MAX === $priority && 2 === $count );
    $GLOBALS['filter'] = $fn;
}
function remove_filter( $hook, $fn ) { check( $GLOBALS['filter'] === $fn ); unset( $GLOBALS['filter'] ); }
function wp_trash_post( $id ) {
    global $writes, $post, $cycle, $change, $meta;
    check( EMPTY_TRASH_DAYS > 0 && 12 === $id && 'trash' !== $post->post_status );
    $writes++;
    $cycle = array(
        array( 'meta_id' => 100 + 2 * $writes, 'meta_key' => '_wp_trash_meta_status', 'meta_value' => $post->post_status ),
        array( 'meta_id' => 101 + 2 * $writes, 'meta_key' => '_wp_trash_meta_time', 'meta_value' => '1720000000' ),
    );
    $post->post_status = 'trash';
    $post->post_name = 'atelier__trashed';
    if ( 'lost' === $change ) { return false; }
    if ( 'elementor' === $change ) { $meta['_elementor_data'][] = 'changed'; }
    if ( 'status' === $change ) { $post->post_status = 'draft'; }
    if ( 'duplicate' === $change ) { $cycle[] = $cycle[0]; }
    return clone $post;
}
function wp_untrash_post( $id ) {
    global $post, $cycle, $filter, $writes;
    check( 12 === $id && 'trash' === $post->post_status );
    check( 'publish' === $filter( 'publish', 99 ) );
    $writes++;
    $post->post_status = $filter( 'publish', $id );
    $post->post_name = 'atelier';
    $cycle = array();
    return clone $post;
}
$wpdb = new class {
    public $postmeta = 'wp_postmeta';
    public $last_error = '';
    public function prepare( $query, $id ) { check( 12 === $id ); return $query; }
    public function get_results( $query, $format ) {
        check( str_starts_with( $query, 'SELECT meta_id' ) && ARRAY_A === $format );
        return $GLOBALS['cycle'];
    }
};
function reset_state() {
    global $logged_in, $blocked, $locked, $woo, $options, $post, $cycle, $writes, $change, $meta;
    $logged_in = true; $blocked = ''; $locked = false; $woo = ''; $writes = 0; $change = '';
    $options = array(); $cycle = array(); $meta = array( '_elementor_data' => array( 'original' ) );
    $post = (object) array( 'ID' => 12, 'post_type' => 'page', 'post_status' => 'publish', 'post_password' => '',
        'post_title' => 'Atelier', 'post_content' => 'Texte', 'post_excerpt' => '', 'post_name' => 'atelier',
        'post_modified_gmt' => '2026-03-15 09:00:00', 'post_author' => '1', 'post_parent' => '0' );
}
function call_route( $body = null ) {
    $route = $GLOBALS['routes'][ null === $body ? 'GET' : 'POST' ];
    $request = new Request( $body );
    $permission = $route['permission_callback']( $request );
    return is_wp_error( $permission ) ? $permission : $route['callback']( $request );
}
function expect_error( $input, $status ) {
    $result = call_route( $input );
    check( is_wp_error( $result ) && $result->data['status'] === $status );
}
require __DIR__ . '/../../ops/wordpress-elementor/inrcy-elementor/page-trash.php';
reset_state();
check( array_keys( $routes ) === array( 'GET', 'POST' ) );
$input = array( 'confirm' => true, 'operation' => 'trash', 'revision' => 'disabled' === $scenario ? str_repeat( 'a', 64 ) : call_route()['revision'] );
switch ( $scenario ) {
    case 'protection':
        foreach ( array( 'edit_post', 'delete_post', 'edit_pages', 'delete_pages' ) as $cap ) {
            $blocked = $cap; expect_error( $input, 403 );
        }
        $blocked = ''; $logged_in = false; expect_error( $input, 403 ); $logged_in = true;
        foreach ( array( 'page_on_front', 'page_for_posts', 'wp_page_for_privacy_policy', 'woocommerce_shop_page_id',
            'woocommerce_cart_page_id', 'woocommerce_checkout_page_id', 'woocommerce_myaccount_page_id', 'woocommerce_terms_page_id' ) as $option ) {
            $options[ $option ] = '12'; expect_error( $input, 422 ); unset( $options[ $option ] );
        }
        $woo = 'checkout'; expect_error( $input, 422 ); $woo = '';
        $post->post_password = 'protected'; expect_error( $input, 422 ); $post->post_password = '';
        foreach ( array( 'private', 'future', 'pending', 'auto-draft', 'trash' ) as $status ) {
            $post->post_status = $status; expect_error( $input, 422 );
        }
        $post->post_type = 'post'; expect_error( $input, 404 );
        check( 0 === $writes );
        break;
    case 'disabled':
        expect_error( $input, 422 ); check( 0 === $writes );
        break;
    case 'restore':
        $trashed = call_route( $input );
        check( 'trash' === $trashed['status'] && $trashed === call_route() );
        $undo = array( 'operation' => 'restore', 'confirm' => true, 'revision' => $trashed['revision'] );
        expect_error( $input, 409 );
        $restored = call_route( $undo );
        check( 'draft' === $restored['status'] && $restored === call_route() && ! isset( $GLOBALS['filter'] ) );
        $input['revision'] = $restored['revision'];
        $again = call_route( $input );
        check( 'trash' === $again['status'] && $trashed['revision'] !== $again['revision'] );
        expect_error( $undo, 409 ); check( 3 === $writes );
        break;
    case 'concurrency':
        foreach ( array( array( 'id' => 98 ), array( 'force' => true ), array( 'confirm' => 1 ),
            array( 'operation' => 'delete' ), array( 'revision' => array() ) ) as $patch ) {
            expect_error( array_replace( $input, $patch ), 400 );
        }
        $locked = true; expect_error( $input, 409 ); $locked = false;
        $options['inrcy_page_trash_guard_12'] = time(); expect_error( $input, 409 ); $options = array();
        $post->post_content = 'new'; expect_error( $input, 409 );
        check( 0 === $writes && empty( $options ) );
        break;
    case 'verification':
        foreach ( array( 'lost', 'status', 'elementor', 'duplicate' ) as $failure ) {
            reset_state(); $change = $failure; expect_error( $input, 500 );
            check( 1 === $writes && empty( $options ) );
        }
        break;
    default: throw new Exception( 'Unexpected scenario' );
}
echo json_encode( array( 'ok' => true, 'scenario' => $scenario ) );
