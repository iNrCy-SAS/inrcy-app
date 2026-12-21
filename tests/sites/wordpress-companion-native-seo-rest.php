<?php
/** WP-CLI eval-file on a disposable offline WordPress, with --skip-plugins=seo-by-rank-math. */
if ( ! defined( 'WP_CLI' ) || ! WP_CLI || ! defined( 'WP_HTTP_BLOCK_EXTERNAL' ) || ! WP_HTTP_BLOCK_EXTERNAL
    || false === strpos( ABSPATH, 'plugin-check-env' ) ) { throw new Exception( 'Disposable offline WordPress required.' ); }

function native_check( $ok, $message ) { if ( ! $ok ) { throw new Exception( $message ); } }
function native_request( $method, $route, $input = null ) {
    $r = new WP_REST_Request( $method, $route );
    if ( 'GET' === $method ) { $r->set_param( 'context', 'edit' ); }
    if ( $input ) { $r->set_header( 'content-type', 'application/json' ); $r->set_body( wp_json_encode( $input ) ); }
    return rest_do_request( $r );
}
function native_head( $id, $type ) {
    $GLOBALS['wp_query'] = new WP_Query( array( 'page' === $type ? 'page_id' : 'p' => $id ) );
    $GLOBALS['wp_the_query'] = $GLOBALS['wp_query'];
    $GLOBALS['post'] = get_post( $id );
    setup_postdata( $GLOBALS['post'] );
    do_action( 'wp' );
    ob_start();
    do_action( 'wp_head' );
    return ob_get_clean();
}

native_check( class_exists( 'INRCY_Native_SEO' ) && ! defined( 'RANK_MATH_VERSION' ), 'Companion required without Rank Math.' );
// Skipping the plugin in WP-CLI does not necessarily remove its persisted
// activation flag. Simulate an inactive provider for this process only.
add_filter( 'option_active_plugins', static function ( $plugins ) {
    return array_values( array_filter( $plugins, static function ( $name ) { return 0 !== strpos( $name, 'seo-by-rank-math/' ); } ) );
} );
wp_set_current_user( get_user_by( 'login', 'localcheck' )->ID );
set_current_screen( 'front' );
$GLOBALS['_wp_theme_features']['title-tag'] = array();
$results = array();
foreach ( array( 'page' => 'pages', 'post' => 'posts' ) as $type => $collection ) {
    $id = wp_insert_post( array( 'post_type' => $type, 'post_status' => 'publish', 'post_title' => 'Unchanged visible title', 'post_content' => 'Original editorial copy' ), true );
    native_check( ! is_wp_error( $id ), 'Fixture post creation' );
    try {
        $post = get_post( $id, ARRAY_A );
        $path = '/inrcy-elementor/v1/native-seo/' . $id;
        $get = native_request( 'GET', '/wp/v2/' . $collection . '/' . $id );
        $s = $get->get_data()['inrcy_native_seo'] ?? null;
        native_check( is_array( $s ) && $s['titleSupported'] && ! $s['canUndo'], 'Private REST field ' . $type . ' ' . $get->get_status() );
        $apply = array( 'operation' => 'apply', 'revision' => $s['revision'], 'title' => 'Métier & équipe', 'description' => 'Une description "utile" & claire.' );
        $saved = native_request( 'POST', $path, $apply );
        native_check( 200 === $saved->get_status(), 'Apply ' . wp_json_encode( $saved->get_data() ) );
        $after = $saved->get_data();
        native_check( $after['canUndo'] && $apply['title'] === $after['title'] && $post === get_post( $id, ARRAY_A ), 'Pair only, no editorial writes' );
        native_check( 409 === native_request( 'POST', $path, $apply )->get_status(), 'Stale update' );
        $head = native_head( $id, $type );
        native_check( false !== strpos( $head, '<title>Métier &amp; équipe</title>' ), 'Document title ' . $type );
        native_check( 1 === substr_count( $head, 'name="description"' ) && false !== strpos( $head, 'Une description &quot;utile&quot; &amp; claire.' ), 'Escaped description ' . $type );
        $other = static function () { echo '<META content="Theme" NAME="Description">'; };
        add_action( 'wp_head', $other, 45 );
        $with_theme = native_head( $id, $type );
        remove_action( 'wp_head', $other, 45 );
        native_check( false !== strpos( $with_theme, 'content="Theme"' ) && false === strpos( $with_theme, 'Une description' ), 'No duplicate when a theme owns the description' );
        $undo = native_request( 'POST', $path, array( 'operation' => 'undo', 'revision' => $after['revision'] ) );
        $restored = $undo->get_data();
        native_check( 200 === $undo->get_status() && ! $restored['canUndo'] && '' === $restored['title'] && '' === $restored['description'] && $s['revision'] !== $restored['revision'], 'Precise undo' );
        $head = native_head( $id, $type );
        native_check( false === strpos( $head, 'Une description' ) && false === strpos( $head, 'Métier &amp;' ), 'Native output restored' );
        $results[ $type ] = array( 'apply' => 200, 'stale' => 409, 'undo' => 200, 'head' => true, 'duplicateAvoided' => true );
    } finally {
        wp_delete_post( $id, true );
        wp_reset_postdata();
    }
}
echo wp_json_encode( $results ) . "\n";
