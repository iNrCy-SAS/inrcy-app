<?php
/** WP-CLI eval-file against the packaged companion on a disposable offline WordPress. */
if ( ! defined( 'WP_CLI' ) || ! WP_CLI || ! defined( 'WP_HTTP_BLOCK_EXTERNAL' ) || ! WP_HTTP_BLOCK_EXTERNAL
    || false === strpos( ABSPATH, 'plugin-check-env' ) ) { throw new Exception( 'Disposable offline WordPress required.' ); }

function appearance_check( $ok, $message ) { if ( ! $ok ) { throw new Exception( $message ); } }
function appearance_rest( $route, $input = null, $expected = 200 ) {
    $request = new WP_REST_Request( null === $input ? 'GET' : 'POST', $route );
    if ( null !== $input ) {
        $request->set_header( 'content-type', 'application/json' );
        $request->set_body( wp_json_encode( $input ) );
    }
    $response = rest_do_request( $request );
    $data = $response->get_data();
    appearance_check( $response->get_status() === $expected, $request->get_method() . ' ' . $route .
        ' expected ' . $expected . ', got ' . $response->get_status() . ' ' . ( $data['code'] ?? '' ) );
    if ( 200 === $expected ) {
        appearance_check( 1 === $data['version'] && preg_match( '/^[a-f0-9]{64}$/D', $data['revision'] ) && is_bool( $data['canUndo'] ), 'Versioned response' );
        $data['values'] = (array) $data['values'];
    }
    return $data;
}
function appearance_write( $route, $state, $patch, $values ) {
    $input = array( 'revision' => $state['revision'], 'confirm' => true ) + $patch;
    $result = appearance_rest( $route, $input );
    appearance_check( $result['values'] === $values && $state['revision'] !== $result['revision']
        && $result['canUndo'] === ! isset( $patch['undo'] ), 'Exact state after write' );
    appearance_check( $result === appearance_rest( $route ), 'Undo and revision persist after a reload' );
    appearance_rest( $route, $input, 409 );
    return $result;
}
function appearance_css( $type, $id ) {
    $GLOBALS['wp_query'] = new WP_Query( array( ( 'page' === $type ? 'page_id' : 'p' ) => $id ) );
    $GLOBALS['wp_the_query'] = $GLOBALS['wp_query'];
    $GLOBALS['post'] = get_post( $id );
    setup_postdata( $GLOBALS['post'] );
    $handle = 'inrcy-elementor-appearance';
    wp_dequeue_style( $handle );
    wp_deregister_style( $handle );
    appearance_check( false !== has_action( 'wp_enqueue_scripts', array( 'INRCY_Appearance', 'enqueue' ) ), 'Style registered' );
    INRCY_Appearance::enqueue();
    return implode( '', (array) wp_styles()->get_data( $handle, 'after' ) );
}

$editor = get_user_by( 'login', 'localcheck' );
appearance_check( $editor && defined( 'ELEMENTOR_VERSION' ), 'Local editor and Elementor required' );
wp_set_current_user( $editor->ID );
set_current_screen( 'front' );
$widgets = array(
    array( 'id' => 'a17c9bf', 'elType' => 'widget', 'widgetType' => 'heading', 'elements' => array(), 'settings' => array( 'title' => 'Titre', 'header_size' => 'h2' ) ),
    array( 'id' => 'b81f20e', 'elType' => 'widget', 'widgetType' => 'text-editor', 'elements' => array(), 'settings' => array( 'editor' => '<p>Paragraphe.</p>' ) ),
    array( 'id' => 'c91fffe', 'elType' => 'widget', 'widgetType' => 'icon-box', 'elements' => array(), 'settings' => array( 'title_text' => 'Services', 'description_text' => 'Prestations.' ) ),
    array( 'id' => 'd6d012e', 'elType' => 'widget', 'widgetType' => 'image-box', 'elements' => array(), 'settings' => array( 'description_text' => 'Réalisations' ) ),
    array( 'id' => 'edec312', 'elType' => 'widget', 'widgetType' => 'button', 'elements' => array(), 'settings' => array( 'text' => 'Devis', 'link' => array( 'url' => '/devis/' ) ) ),
    array( 'id' => 'edec313', 'elType' => 'widget', 'widgetType' => 'icon-list', 'elements' => array(), 'settings' => array( 'icon_list' => array(
        array( '_id' => 'efef110', 'text' => 'Téléphone', 'link' => array( 'url' => 'tel:+33123' ) ),
        array( '_id' => 'efef111', 'text' => 'Courriel', 'link' => array( 'url' => 'mailto:test@example.test' ) ),
    ) ) ),
);
$style = array( 'color' => '#112233', 'background' => '#abcdef', 'fontSize' => 28, 'align' => 'center', 'lineHeight' => 150, 'font' => 'serif' );
$text = array( 'color' => '#ccddee' );
$results = array();
foreach ( array( 'page' => 'pages', 'post' => 'posts' ) as $type => $collection ) {
    $id = wp_insert_post( array( 'post_type' => $type, 'post_status' => 'publish', 'post_title' => 'Document', 'post_content' => 'Corps' ), true );
    appearance_check( ! is_wp_error( $id ), 'Create local resource' );
    try {
        update_post_meta( $id, '_elementor_edit_mode', 'builder' );
        update_post_meta( $id, '_elementor_data', wp_slash( wp_json_encode( $widgets ) ) );
        $theme = get_theme_mods();
        $base = '/inrcy-site/v1/' . $collection . '/' . $id;
        $route = $base . '/appearance';
        $state = appearance_rest( $route );
        $spacing = appearance_rest( $base . '/spacing' );
        appearance_check( ! $state['values'] && ! $state['canUndo'] && $state['revision'] !== $spacing['revision'], 'Independent revision' );
        $change = array( 'widget' => 'a17c9bf', 'style' => $style );
        $input = array( 'revision' => $state['revision'] ) + $change;
        wp_set_current_user( 0 );
        appearance_rest( $route, null, 403 );
        appearance_rest( $route, $input + array( 'confirm' => true ), 403 );
        wp_set_current_user( $editor->ID );
        appearance_rest( $route, $input, 400 );
        appearance_rest( $route, array( 'style' => array( 'css' => 'display:none' ), 'confirm' => true ) + $input, 400 );
        appearance_rest( $route, array( 'style' => array( 'font' => 'serif;display:none' ), 'confirm' => true ) + $input, 400 );
        appearance_rest( $route, array( 'style' => array( 'color' => '#777777', 'background' => '#ffffff' ), 'confirm' => true ) + $input, 400 );
        appearance_rest( $route, array( 'widget' => 'unknown', 'confirm' => true ) + $input, 422 );
        appearance_check( $state === appearance_rest( $route ), 'Refusals leave data intact' );
        $first = appearance_write( $route, $state, $change, array( 'a17c9bf' => $style ) );
        appearance_check( $spacing === appearance_rest( $base . '/spacing' ), 'Appearance preserves spacing' );
        $gap = appearance_write( $base . '/spacing', $spacing, array( 'widget' => 'a17c9bf', 'gap' => 16 ), array( 'a17c9bf' => 16 ) );
        appearance_check( $first === appearance_rest( $route ), 'Spacing preserves appearance' );
        $both = appearance_write( $route, $first, array( 'widget' => 'b81f20e', 'style' => $text ), array( 'a17c9bf' => $style, 'b81f20e' => $text ) );
        $reset = appearance_write( $route, $both, array( 'widget' => 'a17c9bf', 'style' => null ), array( 'b81f20e' => $text ) );
        $css = appearance_css( $type, $id );
        appearance_check( ! str_contains( $css, 'a17c9bf' ) && str_contains( $css, 'b81f20e' ), 'Targeted reset' );
        $restored = appearance_write( $route, $reset, array( 'undo' => true ), $both['values'] );
        appearance_check( $gap === appearance_rest( $base . '/spacing' ) && $restored['revision'] !== $both['revision'], 'Undo isolation and stale form' );
        $css = appearance_css( $type, $id );
        foreach ( array( '[data-elementor-id="' . $id . '"] .elementor-widget[data-id="a17c9bf"]', 'background-color:#abcdef!important',
            'font-size:28px!important', 'text-align:center!important', 'line-height:150%!important', 'color:#ccddee!important', 'font-family:Georgia,serif!important' ) as $rule ) {
            appearance_check( str_contains( $css, $rule ), 'Scoped CSS: ' . $rule );
        }
        appearance_check( 'publish' === get_post_status( $id ) && 'Corps' === get_post( $id )->post_content
            && 'Document' === get_post( $id )->post_title && $theme === get_theme_mods(), 'Content, status and theme unchanged' );
        appearance_check( wp_json_encode( $widgets ) === get_post_meta( $id, '_elementor_data', true ), 'Elementor layout preserved' );
        $with_icon = appearance_write( $route, $restored, array( 'widget' => 'c91fffe', 'style' => $style ), $restored['values'] + array( 'c91fffe' => $style ) );
        $boxes = appearance_write( $route, $with_icon, array( 'widget' => 'd6d012e', 'style' => $text ), $with_icon['values'] + array( 'd6d012e' => $text ) );
        $icon_gap = appearance_write( $base . '/spacing', $gap, array( 'widget' => 'c91fffe', 'gap' => 24 ), $gap['values'] + array( 'c91fffe' => 24 ) );
        appearance_write( $base . '/spacing', $icon_gap, array( 'widget' => 'd6d012e', 'gap' => 32 ), $icon_gap['values'] + array( 'd6d012e' => 32 ) );
        $css = appearance_css( $type, $id );
        appearance_check( str_contains( $css, 'c91fffe' ) && str_contains( $css, 'd6d012e' ) && str_contains( $css, '.elementor-icon-box-description' )
            && str_contains( $css, '.elementor-image-box-title' ), 'Static icon and image boxes' );
        $changed = $widgets;
        $changed[0]['settings']['__dynamic__'] = array( 'title' => 'dynamic' );
        $changed[2]['settings']['__dynamic__'] = array( 'description_text' => 'dynamic' );
        update_post_meta( $id, '_elementor_data', wp_slash( wp_json_encode( $changed ) ) );
        appearance_rest( $route, array( 'revision' => $boxes['revision'], 'confirm' => true ) + $change, 409 );
        $current = appearance_rest( $route );
        appearance_rest( $route, array( 'revision' => $current['revision'], 'confirm' => true ) + $change, 422 );
        appearance_rest( $route, array( 'widget' => 'c91fffe', 'revision' => $current['revision'], 'confirm' => true ) + $change, 422 );
        $css = appearance_css( $type, $id );
        appearance_check( ! str_contains( $css, 'a17c9bf' ) && ! str_contains( $css, 'c91fffe' ) && str_contains( $css, 'd6d012e' ), 'No styling on a dynamic widget' );
        $button = appearance_write( $route, $current, array( 'widget' => 'edec312', 'style' => $style ), $current['values'] + array( 'edec312' => $style ) );
        appearance_write( $route, $button, array( 'widget' => 'edec313', 'style' => $style ), $button['values'] + array( 'edec313' => $style ) );
        $current_gap = appearance_rest( $base . '/spacing' );
        appearance_write( $base . '/spacing', $current_gap, array( 'widget' => 'edec313', 'gap' => 16 ), $current_gap['values'] + array( 'edec313' => 16 ) );
        $css = appearance_css( $type, $id );
        appearance_check( str_contains( $css, '.elementor-button-text' ) && str_contains( $css, '.elementor-icon-list-text' )
            && str_contains( $css, 'justify-content:center!important' ) && ! str_contains( $css, 'mailto:' ), 'Button and linked list labels' );
        appearance_check( wp_json_encode( $changed ) === get_post_meta( $id, '_elementor_data', true ), 'All links and labels intact' );
        $results[ $type ] = array( 'apply' => true, 'reset' => true, 'undo' => true, 'independent' => true, 'boxes' => true,
            'css' => true, 'stale' => 409, 'anonymous' => 403, 'dynamic' => 422 );
    } finally {
        wp_set_current_user( $editor->ID );
        wp_delete_post( $id, true );
        wp_reset_postdata();
    }
}
echo wp_json_encode( $results ) . "\n";
