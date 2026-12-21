<?php
/** WP-CLI eval-file, disposable offline WordPress with Elementor and the companion only. */
if ( ! defined( 'WP_CLI' ) || ! WP_CLI || ! defined( 'WP_HTTP_BLOCK_EXTERNAL' ) || ! WP_HTTP_BLOCK_EXTERNAL
    || false === strpos( ABSPATH, 'plugin-check-env' ) ) { throw new Exception( 'Disposable offline WordPress required.' ); }

function structure_check( $ok, $message ) { if ( ! $ok ) { throw new Exception( $message ); } }
function structure_request( $route, $input = null, $expected = 200, $code = null ) {
    $request = new WP_REST_Request( null === $input ? 'GET' : 'POST', $route );
    if ( null !== $input ) {
        $request->set_header( 'content-type', 'application/json' );
        $request->set_body( wp_json_encode( $input ) );
    }
    $response = rest_do_request( $request );
    $data = $response->get_data();
    structure_check( $expected === $response->get_status() && ( ! $code || $code === ( $data['code'] ?? null ) ),
        $request->get_method() . ' ' . $route . ' expected ' . $expected . ', got ' . $response->get_status() . ' ' . ( $data['code'] ?? '' ) );
    if ( 200 === $expected ) {
        structure_check( 1 === $data['version'] && preg_match( '/^[a-f0-9]{64}$/D', $data['revision'] ), 'Versioned structure response' );
    }
    return $data;
}
function structure_apply( $route, $state, $keys ) {
    $input = array( 'revision' => $state['revision'], 'keys' => $keys );
    $changed = structure_request( $route, $input );
    structure_check( ! empty( $keys ) && $changed['revision'] !== $state['revision'] && is_string( $changed['undo'] ) && '' !== $changed['undo']
        && $changed['applied'] === $keys, 'Only the reviewed keys may be applied' );
    $readback = structure_request( $route );
    structure_check( $readback['revision'] === $changed['revision'] && $readback['undo'] === $changed['undo'], 'Stable undo after reopening' );
    structure_request( $route, $input, 409, 'inrcy_structure_conflict' );
    return array( 'revision' => $changed['revision'], 'undo' => $changed['undo'] );
}
function structure_undo( $route, $undo, $expected_keys ) {
    $restored = structure_request( $route, $undo );
    structure_check( ! empty( $restored['applied'] ) && $restored['applied'] === $expected_keys && $restored['revision'] !== $undo['revision']
        && empty( $restored['undo'] ), 'Undo reports exactly the original keys' );
    $readback = structure_request( $route );
    structure_check( $restored['revision'] === $readback['revision'] && empty( $readback['undo'] ), 'No stale undo after restoration' );
}
function structure_heading( $state ) {
    $changes = array_values( array_filter( $state['changes'], static fn( $c ) => 'heading' === $c['type'] ) );
    structure_check( 1 === count( $changes ) && 'h3' === strtolower( $changes[0]['before'] ) &&
        'h2' === strtolower( $changes[0]['after'] ) && str_contains( $changes[0]['label'], 'Éditeur du site' ), 'H3 → H2 review' );
    return $changes[0]['key'];
}

$editor = get_user_by( 'login', 'localcheck' );
structure_check( $editor && defined( 'ELEMENTOR_VERSION' ), 'Local fixture editor and Elementor required' );
wp_set_current_user( $editor->ID );
$body = '<!-- wp:paragraph --><p>Texte à conserver <strong>intact</strong>.</p><!-- /wp:paragraph -->';
$page = wp_insert_post( array( 'post_type' => 'page', 'post_status' => 'publish', 'post_title' => 'Page locale' ), true );
$post = wp_insert_post( array( 'post_type' => 'post', 'post_status' => 'publish', 'post_title' => 'Article local', 'post_content' => $body ), true );
$image = 0;
try {
    structure_check( ! is_wp_error( $page ) && ! is_wp_error( $post ), 'Published fixtures' );
    $theme = get_theme_mods();
    update_post_meta( $page, '_wp_page_template', 'default' );
    $route = '/inrcy-site/v1/pages/' . $page . '/structure';
    $upload = wp_upload_bits( 'inrcy-structure.png', null, file_get_contents( ABSPATH . WPINC . '/images/w-logo-blue.png' ) );
    structure_check( empty( $upload['error'] ), 'Local image' );
    $image = wp_insert_attachment( array( 'post_mime_type' => 'image/png', 'post_title' => 'Logo', 'post_status' => 'inherit' ), $upload['file'], $page, true );
    structure_check( ! is_wp_error( $image ), 'Local attachment' );
    $alt = 'Logo bleu de WordPress';
    update_post_meta( $image, '_wp_attachment_image_alt', $alt );
    $heading = '<!-- wp:heading {"level":3} --><h3 class="wp-block-heading">Éditeur du site</h3><!-- /wp:heading -->';
    $picture = '<!-- wp:image {"id":' . $image . '} --><figure class="wp-block-image"><img src="' . esc_url( wp_get_attachment_url( $image ) ) .
        '" class="wp-image-' . $image . '" /></figure><!-- /wp:image -->';
    $original = '<!-- wp:heading {"level":1} --><h1 class="wp-block-heading">Mentions légales</h1><!-- /wp:heading -->' . "\n" . $heading . "\n" . $body . "\n" . $picture;
    wp_update_post( wp_slash( array( 'ID' => $page, 'post_content' => $original ) ) );
    $state = structure_request( $route );
    $heading_key = structure_heading( $state );
    $alts = array_values( array_filter( $state['changes'], static fn( $c ) => 'alt' === $c['type'] ) );
    structure_check( 2 === count( $state['changes'] ) && 1 === count( $alts ) && $alts[0]['after'] === $alt, 'ALT comes from the media library' );
    $alt_key = $alts[0]['key'];
    $input = array( 'revision' => $state['revision'], 'keys' => array( $alt_key ) );
    wp_set_current_user( 0 );
    structure_request( $route, null, 403, 'inrcy_structure_forbidden' );
    structure_request( $route, $input, 403, 'inrcy_structure_forbidden' );
    wp_set_current_user( $editor->ID );
    structure_request( $route, $input + array( 'after' => 'Client text' ), 400, 'inrcy_structure_invalid_request' );
    structure_request( $route, array( 'revision' => $state['revision'], 'keys' => array( 'heading:99' ) ), 422, 'inrcy_structure_invalid_selection' );
    structure_check( get_post( $page )->post_content === $original, 'Refusals leave content intact' );
    $undo = structure_apply( $route, $state, array( $alt_key ) );
    $after = get_post( $page )->post_content;
    structure_check( str_contains( $after, 'alt="' . $alt . '"' ) && str_contains( $after, $heading ) && str_contains( $after, $body ), 'ALT only' );
    structure_undo( $route, $undo, array( $alt_key ) );
    structure_check( get_post( $page )->post_content === $original, 'Exact ALT undo' );
    $state = structure_request( $route );
    $heading_key = structure_heading( $state );
    $undo = structure_apply( $route, $state, array( $heading_key ) );
    $after = get_post( $page )->post_content;
    structure_check( str_contains( $after, '<h2 class="wp-block-heading">Éditeur du site</h2>' ) &&
        str_contains( $after, $picture ) && str_contains( $after, $body ) && ! str_contains( $after, '"level":3' ), 'Consistent Gutenberg heading, untouched image and paragraph' );
    structure_undo( $route, $undo, array( $heading_key ) );
    structure_check( get_post( $page )->post_content === $original && 'Page locale' === get_post( $page )->post_title, 'Exact Gutenberg undo' );

    // The local installation may have plain permalinks. Model one HTTPS
    // pretty permalink in memory, without changing its rewrite rules or host.
    $https_home = static fn( $url ) => set_url_scheme( $url, 'https' );
    add_filter( 'home_url', $https_home );
    $canonical = home_url( '/atelier-local/' );
    $http = set_url_scheme( $canonical, 'http' );
    $permalink = static fn( $url, $target ) => $target->ID === $post ? $canonical : $url;
    $resolve = static fn( $url ) => $url === $canonical ? home_url( '/?p=' . $post ) : $url;
    add_filter( 'post_link', $permalink, 10, 2 );
    add_filter( 'url_to_postid', $resolve );
    try {
        structure_check( $post === url_to_postid( $canonical ) && $canonical === get_permalink( $post ), 'Local HTTPS permalink' );
        $buttons = '<!-- wp:buttons --><div class="wp-block-buttons"><!-- wp:button --><div class="wp-block-button">' .
            '<a class="wp-block-button__link wp-element-button" href="' . $http . '">Écrire à l’atelier</a></div><!-- /wp:button --></div><!-- /wp:buttons -->';
        $list = '<!-- wp:list --><ul class="wp-block-list"><!-- wp:list-item --><li>Été, hiver</li><!-- /wp:list-item -->' . "\n" .
            '<!-- wp:list-item --><li>Équipe : <a href="' . $http . '">Contact</a></li><!-- /wp:list-item --></ul><!-- /wp:list -->';
        $nested = '<!-- wp:cover --><div class="wp-block-cover"><span aria-hidden="true" class="wp-block-cover__background has-background-dim"></span>' .
            '<div class="wp-block-cover__inner-container">' . $heading . "\n" . $buttons . "\n" .
            '<!-- wp:details --><details class="wp-block-details"><summary>Coordonnées</summary>' .
            '<!-- wp:quote --><blockquote class="wp-block-quote">' . $list . "\n" . $picture . '<cite>Équipe</cite></blockquote><!-- /wp:quote -->' .
            '</details><!-- /wp:details --></div></div><!-- /wp:cover -->';
        wp_update_post( wp_slash( array( 'ID' => $page, 'post_content' => $nested ) ) );
        $state = structure_request( $route );
        structure_check( array_column( $state['changes'], 'type' ) === array( 'heading', 'link', 'link', 'alt' ), 'Static Gutenberg hierarchy' );
        $keys = array_column( array_slice( $state['changes'], 1, 2 ), 'key' );
        $undo = structure_apply( $route, $state, $keys );
        $after = get_post( $page )->post_content;
        structure_check( $after === str_replace( $http, $canonical, $nested ) && serialize_blocks( parse_blocks( $after ) ) === $after,
            'Only button and list HTTP schemes changed, preserving the original native blocks' );
        structure_undo( $route, $undo, $keys );
        structure_check( get_post( $page )->post_content === $nested, 'Exact nested Gutenberg undo' );
    } finally {
        remove_filter( 'url_to_postid', $resolve );
        remove_filter( 'post_link', $permalink );
        remove_filter( 'home_url', $https_home );
    }

    $classic = '<h3>Éditeur du site</h3><p><img src="' . esc_url( wp_get_attachment_url( $image ) ) . '" class="wp-image-' . $image . '" /></p>';
    wp_update_post( wp_slash( array( 'ID' => $page, 'post_content' => $classic ) ) );
    $state = structure_request( $route );
    $edits = array_column( $state['changes'], null, 'type' );
    structure_check( isset( $edits['alt'] ) && $edits['alt']['after'] === $alt, 'Classic ALT from media library' );
    $keys = array( $edits['alt']['key'] );
    $undo = structure_apply( $route, $state, $keys );
    $labelled = get_post( $page )->post_content;
    structure_check( str_contains( $labelled, 'alt="' . $alt . '"' ) && str_contains( $labelled, '<h3>Éditeur du site</h3>' ), 'Classic image only' );
    structure_undo( $route, $undo, $keys );
    structure_check( $classic === get_post( $page )->post_content, 'Exact classic undo' );

    $route = '/inrcy-site/v1/posts/' . $post . '/structure';
    $text_editor = array( array( 'elType' => 'widget', 'id' => 'text1', 'widgetType' => 'text-editor',
        'settings' => array( 'editor' => $classic, 'align' => 'left' ), 'elements' => array() ) );
    update_post_meta( $post, '_elementor_edit_mode', 'builder' );
    update_post_meta( $post, '_elementor_data', wp_slash( wp_json_encode( $text_editor ) ) );
    $state = structure_request( $route );
    $edits = array_column( $state['changes'], null, 'type' );
    structure_check( isset( $edits['alt'] ) && $edits['alt']['after'] === $alt, 'Elementor text editor ALT from media library' );
    $keys = array( $edits['alt']['key'] );
    $undo = structure_apply( $route, $state, $keys );
    $expected = $text_editor;
    $expected[0]['settings']['editor'] = $labelled;
    structure_check( $expected === json_decode( get_post_meta( $post, '_elementor_data', true ), true ), 'Elementor text editor changes image only' );
    structure_undo( $route, $undo, $keys );
    structure_check( wp_json_encode( $text_editor ) === get_post_meta( $post, '_elementor_data', true ), 'Exact text editor undo' );

    $widgets = array( array( 'elType' => 'widget', 'id' => 'w1', 'widgetType' => 'heading',
        'settings' => array( 'title' => 'Éditeur du site', 'header_size' => 'h3', 'align' => 'center' ), 'elements' => array() ) );
    update_post_meta( $post, '_elementor_data', wp_slash( wp_json_encode( $widgets ) ) );
    $state = structure_request( $route );
    $heading_key = structure_heading( $state );
    $undo = structure_apply( $route, $state, array( $heading_key ) );
    $expected = $widgets;
    $expected[0]['settings']['header_size'] = 'h2';
    structure_check( $expected === json_decode( get_post_meta( $post, '_elementor_data', true ), true ) &&
        $body === get_post( $post )->post_content && 'Article local' === get_post( $post )->post_title, 'Elementor changes just header_size' );
    structure_undo( $route, $undo, array( $heading_key ) );
    structure_check( $widgets === json_decode( get_post_meta( $post, '_elementor_data', true ), true ), 'Exact Elementor undo' );
    $state = structure_request( $route );
    $undo = structure_apply( $route, $state, array( structure_heading( $state ) ) );
    $expected[0]['settings']['title'] = 'Modification concurrente';
    update_post_meta( $post, '_elementor_data', wp_slash( wp_json_encode( $expected ) ) );
    structure_request( $route, $undo, 409, 'inrcy_structure_conflict' );
    structure_check( $expected === json_decode( get_post_meta( $post, '_elementor_data', true ), true ), 'Concurrent edit preserved' );
    structure_check( 'publish' === get_post_status( $page ) && 'publish' === get_post_status( $post )
        && 'default' === get_post_meta( $page, '_wp_page_template', true ) && get_theme_mods() === $theme, 'Published statuses and theme settings unchanged' );
    echo wp_json_encode( array( 'heading' => true, 'alt' => true, 'nestedLinks' => true, 'classic' => true, 'elementor' => true, 'textEditor' => true, 'undo' => true, 'stale' => 409, 'anonymous' => 403 ) ) . "\n";
} finally {
    wp_set_current_user( $editor->ID );
    if ( $image && ! is_wp_error( $image ) ) { wp_delete_attachment( $image, true ); }
    if ( ! is_wp_error( $post ) ) { wp_delete_post( $post, true ); }
    if ( ! is_wp_error( $page ) ) { wp_delete_post( $page, true ); }
}
