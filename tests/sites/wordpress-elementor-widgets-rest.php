<?php
/** WP-CLI eval-file against an isolated, offline installation with Elementor. */
if ( ! defined( 'WP_CLI' ) || ! WP_CLI || ! defined( 'WP_HTTP_BLOCK_EXTERNAL' ) || ! WP_HTTP_BLOCK_EXTERNAL
    || ! str_contains( ABSPATH, 'plugin-check-env' ) ) { throw new Exception( 'Disposable offline WordPress required.' ); }

function inrcy_widget_check( $ok, $message ) { if ( ! $ok ) { throw new Exception( $message ); } }
function inrcy_widget_request( $id, $changes = null, $expected = 200 ) {
    if ( null === $changes ) {
        $request = new WP_REST_Request( 'GET', '/wp/v2/pages/' . $id );
        $request->set_query_params( array( 'context' => 'edit', '_fields' => 'id,inrcy_elementor' ) );
    } else {
        $request = new WP_REST_Request( 'POST', '/inrcy-elementor/v1/pages/' . $id );
        $request->set_header( 'content-type', 'application/json' );
        $request->set_body( wp_json_encode( $changes ) );
    }
    $result = rest_do_request( $request );
    $body = $result->get_data();
    inrcy_widget_check( $result->get_status() === $expected, 'REST ' . $result->get_status() . ' ' . ( $body['code'] ?? '' ) );
    return null === $changes ? $body['inrcy_elementor'] : $body;
}

$editor = get_user_by( 'login', 'localcheck' );
inrcy_widget_check( $editor && defined( 'ELEMENTOR_VERSION' ), 'Local fixture editor and Elementor required' );
wp_set_current_user( $editor->ID );
$page = wp_insert_post( array( 'post_type' => 'page', 'post_status' => 'draft', 'post_title' => 'Atelier test' ), true );
inrcy_widget_check( ! is_wp_error( $page ), 'Local draft required' );
try {
    $widgets = array(
        array( 'id' => 'da10203', 'elType' => 'widget', 'widgetType' => 'heading', 'elements' => array(),
            'settings' => array( 'title' => 'Un artisan à <span>Bruay</span> pour vos projets', 'header_size' => 'h2' ) ),
        array( 'id' => 'de10203', 'elType' => 'widget', 'widgetType' => 'icon-list', 'elements' => array(),
            'settings' => array( 'icon_list' => array(
                array( '_id' => 'abc1234', 'text' => 'Consulter', 'link' => array( 'url' => '/atelier/' ) ),
                array( '_id' => 'abc1235', 'text' => 'Consulter', 'link' => array( 'url' => '/services/' ) ),
            ) ) ),
    );
    $raw = wp_json_encode( $widgets, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES );
    update_post_meta( $page, '_elementor_edit_mode', 'builder' );
    update_post_meta( $page, '_elementor_data', wp_slash( $raw ) );
    $before = inrcy_widget_request( $page );
    inrcy_widget_check( array_column( $before['items'], 'key' ) === array(
        'da10203:title:0', 'da10203:title:1', 'da10203:title:2', 'de10203:text__abc1234:0', 'de10203:text__abc1235:0',
    ) && 'icon-list' === $before['items'][4]['widgetType'] && 2 === $before['items'][4]['row'], 'Static title and repeater identity' );
    $edit = array( 'revision' => $before['revision'], 'changes' => array(
        array( 'key' => 'da10203:title:0', 'text' => 'Un maçon à' ),
        array( 'key' => 'de10203:text__abc1235:0', 'text' => 'Voir nos services' ),
    ) );
    $unsupported = $edit;
    $unsupported['changes'][1]['key'] = 'de10203:link__abc1235:0';
    inrcy_widget_request( $page, $unsupported, 422 );
    inrcy_widget_check( $raw === get_post_meta( $page, '_elementor_data', true ), 'No partial update' );
    $result = inrcy_widget_request( $page, $edit );
    inrcy_widget_check( $result['ok'] && $result['id'] === $page, 'Verified write' );
    inrcy_widget_request( $page, $edit, 409 );
    $widgets[0]['settings']['title'] = 'Un maçon à <span>Bruay</span> pour vos projets';
    $widgets[1]['settings']['icon_list'][1]['text'] = 'Voir nos services';
    $fresh = inrcy_widget_request( $page );
    inrcy_widget_check( $fresh['revision'] !== $before['revision'] && $fresh['items'][1] === $before['items'][1]
        && $fresh['items'][3] === $before['items'][3] && 'Voir nos services' === $fresh['items'][4]['text'], 'Fresh projection' );
    inrcy_widget_check( wp_json_encode( $widgets, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES ) === get_post_meta( $page, '_elementor_data', true )
        && 'draft' === get_post_status( $page ), 'Only reviewed text changed' );
    // The local REST requests run in a single PHP process. Start a new
    // Elementor document as a separate front-end request would.
    \Elementor\Plugin::$instance->documents->get( $page, false );
    $rendered = \Elementor\Plugin::$instance->frontend->get_builder_content( $page );
    inrcy_widget_check( str_contains( $rendered, 'Un maçon à' ) && str_contains( $rendered, 'Bruay' )
        && str_contains( $rendered, 'Consulter' ) && str_contains( $rendered, 'Voir nos services' ),
        'Native Elementor rendering: ' . trim( wp_strip_all_tags( $rendered, true ) ) );
    WP_CLI::success( 'Elementor text updates, protected links, stale writes and native render verified.' );
} finally {
    wp_delete_post( $page, true );
}
