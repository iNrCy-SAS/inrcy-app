<?php
/** WP-CLI eval-file against the packaged companion on a disposable offline WordPress. */
if ( ! defined( 'WP_CLI' ) || ! WP_CLI || ! defined( 'WP_HTTP_BLOCK_EXTERNAL' ) || ! WP_HTTP_BLOCK_EXTERNAL
    || false === strpos( ABSPATH, 'plugin-check-env' ) ) { throw new Exception( 'Disposable offline WordPress required.' ); }

function spacing_check( $ok, $message ) { if ( ! $ok ) { throw new Exception( $message ); } }
function spacing_rest( $route, $input = null, $expected = 200 ) {
    $request = new WP_REST_Request( null === $input ? 'GET' : 'POST', $route );
    if ( null !== $input ) {
        $request->set_header( 'content-type', 'application/json' );
        $request->set_body( wp_json_encode( $input ) );
    }
    $response = rest_do_request( $request );
    $data = $response->get_data();
    spacing_check( $response->get_status() === $expected, $request->get_method() . ' ' . $route .
        ' expected ' . $expected . ', got ' . $response->get_status() . ' ' . ( $data['code'] ?? '' ) );
    if ( 200 === $expected ) {
        spacing_check( 1 === $data['version'] && preg_match( '/^[a-f0-9]{64}$/D', $data['revision'] ) && is_bool( $data['canUndo'] ), 'Versioned response' );
        $data['values'] = (array) $data['values'];
    }
    return $data;
}
function spacing_version( $collection, $id ) {
    $version = null;
    foreach ( array( 'edit', 'view' ) as $context ) {
        $read = new WP_REST_Request( 'GET', '/wp/v2/' . $collection . '/' . $id );
        $read->set_param( 'context', $context );
        $read->set_param( '_fields', 'id,inrcy_site' );
        $response = rest_do_request( $read );
        $data = $response->get_data();
        spacing_check( 200 === $response->get_status() && $data['id'] === $id, 'Read public resource' );
        if ( 'edit' === $context ) {
            $version = $data['inrcy_site'] ?? null;
            spacing_check( is_string( $version ) && version_compare( $version, '1.1.0', '>=' ), 'Private companion version' );
        } else {
            spacing_check( ! array_key_exists( 'inrcy_site', $data ), 'No public companion version' );
        }
    }
    return $version;
}
function spacing_write( $route, $before, $patch, $expected, $can_undo = true ) {
    $input = array( 'revision' => $before['revision'], 'confirm' => true ) + $patch;
    $saved = spacing_rest( $route, $input );
    spacing_check( $before['revision'] !== $saved['revision'] && $saved['values'] === $expected && $saved['canUndo'] === $can_undo, 'Exact spacing change' );
    spacing_check( $saved === spacing_rest( $route ), 'Readback must match the saved values' );
    spacing_rest( $route, $input, 409 );
    return $saved;
}
function spacing_css( $type, $id ) {
    $GLOBALS['wp_query'] = new WP_Query( array( ( 'page' === $type ? 'page_id' : 'p' ) => $id ) );
    $GLOBALS['wp_the_query'] = $GLOBALS['wp_query'];
    $GLOBALS['post'] = get_post( $id );
    setup_postdata( $GLOBALS['post'] );
    $handle = 'inrcy-elementor-spacing';
    wp_dequeue_style( $handle );
    wp_deregister_style( $handle );
    spacing_check( false !== has_action( 'wp_enqueue_scripts', array( 'INRCY_Spacing', 'enqueue' ) ), 'Public style callback registered' );
    INRCY_Spacing::enqueue();
    return implode( '', (array) wp_styles()->get_data( $handle, 'after' ) );
}

$editor = get_user_by( 'login', 'localcheck' );
spacing_check( $editor && defined( 'ELEMENTOR_VERSION' ), 'Local editor and Elementor required' );
wp_set_current_user( $editor->ID );
set_current_screen( 'front' );
$body = '<p>Paragraphe à conserver sans modification.</p>';
$widgets = array();
foreach ( array( 'a17c9bf' => 'Éditeur du site', 'b81f20e' => 'Hébergement' ) as $key => $title ) {
    $widgets[] = array( 'id' => $key, 'elType' => 'widget', 'widgetType' => 'heading', 'elements' => array(),
        'settings' => array( 'title' => $title, 'header_size' => 'h2', 'align' => 'center' ) );
}
$results = array();
foreach ( array( 'page' => 'pages', 'post' => 'posts' ) as $type => $collection ) {
    $id = wp_insert_post( array( 'post_type' => $type, 'post_status' => 'publish', 'post_title' => 'Page locale', 'post_content' => $body ), true );
    spacing_check( ! is_wp_error( $id ), 'Create local resource' );
    try {
        update_post_meta( $id, '_elementor_edit_mode', 'builder' );
        update_post_meta( $id, '_elementor_data', wp_slash( wp_json_encode( $widgets ) ) );
        $version = spacing_version( $collection, $id );
        $theme = get_theme_mods();
        $route = '/inrcy-site/v1/' . $collection . '/' . $id . '/spacing';
        $state = spacing_rest( $route );
        spacing_check( ! $state['values'] && ! $state['canUndo'], 'Defaults on a new document' );
        $change = array( 'widget' => 'a17c9bf', 'gap' => 24 );
        $input = array( 'revision' => $state['revision'] ) + $change;
        wp_set_current_user( 0 );
        spacing_rest( $route, null, 403 );
        spacing_rest( $route, $input + array( 'confirm' => true ), 403 );
        wp_set_current_user( $editor->ID );
        spacing_rest( $route, $input, 400 );
        spacing_rest( $route, array( 'gap' => 17, 'confirm' => true ) + $input, 400 );
        spacing_rest( $route, array( 'css' => 'display:none', 'confirm' => true ) + $input, 400 );
        spacing_rest( $route, array( 'widget' => 'deadbee', 'confirm' => true ) + $input, 422 );
        spacing_check( spacing_rest( $route ) === $state, 'Refusals leave data intact' );
        $first = spacing_write( $route, $state, $change, array( 'a17c9bf' => 24 ) );
        $both = spacing_write( $route, $first, array( 'widget' => 'b81f20e', 'gap' => 48 ), array( 'a17c9bf' => 24, 'b81f20e' => 48 ) );
        $reset = spacing_write( $route, $both, array( 'widget' => 'a17c9bf', 'gap' => 0 ), array( 'b81f20e' => 48 ) );
        $css = spacing_css( $type, $id );
        spacing_check( ! str_contains( $css, 'a17c9bf' ) && str_contains( $css, 'b81f20e' ), 'Reset affects the selected widget only' );
        $restored = spacing_write( $route, $reset, array( 'undo' => true ), $both['values'], false );
        $css = spacing_css( $type, $id );
        spacing_check( str_contains( $css, '[data-elementor-id="' . $id . '"] .elementor-widget[data-id="a17c9bf"]' )
            && str_contains( $css, 'margin-bottom:24px!important' ) && str_contains( $css, 'margin-block-end:48px!important' )
            && str_contains( $css, '+.elementor-widget:not([data-elementor-id]){margin-top:0!important;margin-block-start:0!important}' ),
            'Public style scopes both gaps and prevents negative margins on the next widget' );
        spacing_check( $restored['revision'] !== $both['revision'], 'Old revisions stay invalid after undo' );
        spacing_check( 'publish' === get_post_status( $id ) && $body === get_post( $id )->post_content
            && 'Page locale' === get_post( $id )->post_title && $theme === get_theme_mods(), 'Content, status and theme unchanged' );
        spacing_check( wp_json_encode( $widgets ) === get_post_meta( $id, '_elementor_data', true ), 'Elementor layout preserved' );
        $changed = $widgets;
        $changed[0]['settings']['__dynamic__'] = array( 'title' => 'dynamic' );
        update_post_meta( $id, '_elementor_data', wp_slash( wp_json_encode( $changed ) ) );
        spacing_rest( $route, array( 'revision' => $restored['revision'], 'confirm' => true, 'widget' => 'a17c9bf', 'gap' => 64 ), 409 );
        $current = spacing_rest( $route );
        spacing_check( ! $current['canUndo'] && array( 'b81f20e' => 48 ) === $current['values'], 'Hide the changed dynamic heading' );
        spacing_rest( $route, array( 'revision' => $current['revision'], 'confirm' => true, 'widget' => 'a17c9bf', 'gap' => 64 ), 422 );
        $css = spacing_css( $type, $id );
        spacing_check( ! str_contains( $css, 'a17c9bf' ) && str_contains( $css, 'b81f20e' ), 'Dynamic heading is not styled' );
        $results[ $type ] = array( 'privateVersion' => $version, 'apply' => true, 'reset' => true, 'undo' => true,
            'css' => true, 'stale' => 409, 'anonymous' => 403, 'dynamic' => 422 );
    } finally {
        wp_set_current_user( $editor->ID );
        wp_delete_post( $id, true );
        wp_reset_postdata();
    }
}
echo wp_json_encode( $results ) . "\n";
