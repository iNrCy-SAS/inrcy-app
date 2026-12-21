<?php
/** Reviewed structural corrections. No client-supplied replacement is executed. */
if ( ! defined( 'ABSPATH' ) ) { exit; }

final class INRCY_Structure {
    const HISTORY = '_inrcy_structure_undo_v1';
    const MAX_COUNT = 100;
    const MAX_BYTES = 2097152;

    private static function error( $code, $status = 400 ) {
        return new WP_Error( 'inrcy_structure_' . $code, __( 'This structure update needs verification.', 'inrcy-site-companion' ), array( 'status' => $status ) );
    }

    public static function register() {
        register_rest_field( array( 'page', 'post' ), 'inrcy_site', array(
            'get_callback' => static function ( $object, $field, $request ) {
                if ( 'edit' !== $request->get_param( 'context' ) || empty( $object['id'] ) || ! is_user_logged_in() ) { return null; }
                $id = (int) $object['id'];
                $post = get_post( $id );
                if ( ! $post || ! in_array( $post->post_type, array( 'page', 'post' ), true ) ) { return null; }
                return true === self::allowed( $id, $post->post_type, false ) ? '1.2.0' : null;
            },
            'schema' => array( 'type' => array( 'string', 'null' ), 'context' => array( 'edit' ), 'readonly' => true ),
        ) );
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
                        $permission = self::allowed( $id, $type, 'POST' === $method );
                        if ( is_wp_error( $permission ) ) { return $permission; }
                        if ( 'POST' === $method ) { return self::update( $id, $type, $request ); }
                        $state = self::snapshot( $id, $type );
                        if ( is_wp_error( $state ) ) { return $state; }
                        return array( 'version' => 1, 'revision' => $state['revision'], 'changes' => array_values( $state['changes'] ), 'undo' => $state['undo'] );
                    },
                );
            }
            register_rest_route( 'inrcy-site/v1', '/' . $route . '/(?P<id>[1-9][0-9]{0,14})/structure', $handlers );
        }
    }

    private static function allowed( $id, $type, $write ) {
        if ( ! is_user_logged_in() || ! current_user_can( 'edit_post', $id ) ) { return self::error( 'forbidden', 403 ); }
        $post = get_post( $id );
        if ( ! $post || $post->post_type !== $type ) { return self::error( 'not_found', 404 ); }
        $object = get_post_type_object( $type );
        if ( ! $object || ! current_user_can( $object->cap->publish_posts ) ) { return self::error( 'forbidden', 403 ); }
        if ( $write && function_exists( 'wp_check_post_lock' ) && wp_check_post_lock( $id ) ) { return self::error( 'locked', 409 ); }
        return true;
    }

    private $changes = array();
    private $patches = array();
    private $levels = array( 1 => 1 );
    private $visited = 0;
    private $lookups = 0;

    private function offer( $type, $label, $before, $after, $patches ) {
        $label = trim( preg_replace( '/[\s\p{C}]+/u', ' ', html_entity_decode( wp_strip_all_tags( $label, true ), ENT_QUOTES | ENT_HTML5, 'UTF-8' ) ) );
        if ( count( $this->changes ) >= self::MAX_COUNT || ! preg_match( '/^.{1,160}/us', $label, $match ) ) { return; }
        $key = $type . ':' . count( $this->changes );
        $this->changes[ $key ] = array( 'key' => $key, 'type' => $type, 'label' => $match[0], 'before' => $before, 'after' => $after );
        $this->patches[ $key ] = $patches;
    }

    /** Retain sibling relationships. Never promote to H1 or change an H1.
     * An opaque section interrupts inference until the next known H1/H2. */
    private function level( $old, $editable ) {
        if ( $old <= 2 ) { $this->levels = array( 1 => 1 ); }
        foreach ( array_keys( $this->levels ) as $level ) {
            if ( $level >= $old ) { unset( $this->levels[ $level ] ); }
        }
        $new = $editable && $this->levels ? min( $old, end( $this->levels ) + 1 ) : $old;
        $this->levels[ $old ] = $new;
        return $new;
    }

    private static function static_label( $text ) {
        return is_string( $text ) && strlen( $text ) <= 8000 && ! preg_match( '/[\[\]{}]|<!--|<(?:script|style|template|iframe)\b/i', $text )
            && '' !== trim( wp_strip_all_tags( $text, true ) );
    }

    private function elementor( $raw ) {
        if ( ! did_action( 'elementor/loaded' ) || ( ! str_contains( $raw, '"header_size"' ) && ! str_contains( $raw, '"editor"' ) ) ) { return false; }
        $data = json_decode( $raw, false, 96 );
        if ( ! is_array( $data ) ) { return false; }
        $locations = INRCY_Elementor::string_locations( $raw );
        $seen = array();
        $walk = function ( $nodes, $path ) use ( &$walk, &$seen, $locations, $raw ) {
            if ( ! is_array( $nodes ) ) { return false; }
            foreach ( $nodes as $index => $node ) {
                $id = $node->id ?? null;
                if ( ++$this->visited > 10000 || ! is_object( $node ) || ! is_string( $id )
                    || ! preg_match( '/^[a-zA-Z0-9_-]{1,64}$/D', $id ) || isset( $seen[ $id ] ) ) { return false; }
                $seen[ $id ] = true;
                $base = array_merge( $path, array( $index ) );
                $settings = $node->settings ?? null;
                if ( ! empty( $node->isLocked ) || ! empty( $settings->_elementor_lock ) ) {
                    $this->levels = array();
                    continue;
                }
                if ( 'widget' === ( $node->elType ?? null ) && 'heading' === ( $node->widgetType ?? '' ) ) {
                    $tag = $settings->header_size ?? 'h2';
                    if ( ! is_string( $tag ) || ! preg_match( '/^h([1-6])$/D', $tag, $match )
                        || isset( $settings->__dynamic__->header_size ) || isset( $settings->__globals__->header_size ) ) {
                        $this->levels = array();
                        continue;
                    }
                    $label = $settings->title ?? null;
                    $path_key = json_encode( array_merge( $base, array( 'settings', 'header_size' ) ) );
                    $span = $locations[ $path_key ] ?? null;
                    $editable = $span && $span[2] === $tag && self::static_label( $label ) && ! isset( $settings->__dynamic__->title )
                        && ! isset( $settings->__globals__->title ) && empty( $settings->custom_css );
                    $new = $this->level( (int) $match[1], $editable );
                    if ( $new !== (int) $match[1] ) {
                        $this->offer( 'heading', $label, $tag, 'h' . $new, array( array( $span[0], substr( $raw, $span[0], $span[1] ), '"h' . $new . '"' ) ) );
                    }
                } elseif ( 'widget' === ( $node->elType ?? null ) && 'text-editor' === ( $node->widgetType ?? '' ) ) {
                    $span = $locations[ json_encode( array_merge( $base, array( 'settings', 'editor' ) ) ) ] ?? null;
                    if ( ! $span || ! is_string( $settings->editor ?? null ) || $settings->editor !== $span[2]
                        || isset( $settings->__dynamic__->editor ) || isset( $settings->__globals__->editor )
                        || ! empty( $settings->custom_css ) || ! $this->rich_text( $span[2], $span[0], substr( $raw, $span[0], $span[1] ) ) ) {
                        $this->levels = array();
                    }
                } elseif ( in_array( $node->widgetType ?? '', array( 'template', 'global', 'shortcode', 'html', 'loop-grid' ), true )
                    || ( is_string( $settings->editor ?? null ) && preg_match( '/<h[1-6]\b/i', $settings->editor ) ) ) {
                    $this->levels = array();
                }
                if ( isset( $node->elements ) && ! $walk( $node->elements, array_merge( $base, array( 'elements' ) ) ) ) { return false; }
            }
            return true;
        };
        return $walk( $data, array() );
    }

    private function heading( $html, $offset, $attrs = null, $comment_offset = 0 ) {
        if ( ! preg_match( '~^\s*<h([1-6])(?:\s[^<>]*)?>(.*?)</h\1>\s*$~isD', $html, $m, PREG_OFFSET_CAPTURE ) ) {
            $this->levels = array();
            return;
        }
        $old = (int) $m[1][0];
        $label = $m[2][0];
        $editable = self::static_label( $label ) && ! preg_match( '/<h[1-6]\b|\baria-level\s*=|\bhidden\b/i', $label )
            && ! preg_match( '/\b(?:aria-hidden|aria-level|hidden|role)\b/i', $html );
        if ( null !== $attrs ) {
            $json = serialize_block_attributes( $attrs );
            $marker = '"level":' . $old;
            $editable = $editable && ( $attrs['level'] ?? 2 ) === $old && 1 === substr_count( $json, $marker );
        }
        $new = $this->level( $old, $editable );
        if ( $old === $new ) { return; }
        $patches = array(
            array( $offset + $m[1][1], (string) $old, (string) $new ),
            array( $offset + $m[2][1] + strlen( $label ) + 3, (string) $old, (string) $new ),
        );
        if ( null !== $attrs ) {
            $patches[] = array( $comment_offset + strlen( '<!-- wp:heading ' ) + strpos( $json, $marker ) + strlen( '"level":' ), (string) $old, (string) $new );
        }
        $this->offer( 'heading', $label, 'h' . $old, 'h' . $new, $patches );
    }

    private function image( $html, $offset, $attrs, $classic = false ) {
        $id = $attrs['id'] ?? null;
        if ( ( ! $classic && ( ! is_int( $id ) || $id < 1 ) ) || array_key_exists( 'alt', $attrs ) || ! empty( $attrs['isDecorative'] ) || ! empty( $attrs['decorative'] )
            || ! class_exists( 'WP_HTML_Tag_Processor' )
            || preg_match( '/\b(?:aria-hidden|role|hidden|aria-label|aria-labelledby|decorative|data-src|srcset)\b/i', $html )
            || 1 !== preg_match_all( '/<img(?=\s)/i', $html, $m, PREG_OFFSET_CAPTURE ) ) { return; }
        $tags = new WP_HTML_Tag_Processor( $html );
        if ( ! $tags->next_tag( 'img' ) || null !== $tags->get_attribute( 'alt' ) || ++$this->lookups > self::MAX_COUNT ) { return; }
        $src = $tags->get_attribute( 'src' );
        if ( ! is_string( $src ) || ! preg_match( '~^https?://[^<>"\s?#]+$~iD', $src ) ) { return; }
        $matches = preg_match_all( '/(?:^|\s)wp-image-([1-9]\d{0,14})(?=\s|$)/', (string) $tags->get_attribute( 'class' ), $ids );
        if ( $matches > 1 || ( $matches && $id && (int) $ids[1][0] !== $id ) ) { return; }
        if ( ! $id ) { $id = $matches ? (int) $ids[1][0] : attachment_url_to_postid( $src ); }
        if ( ! $id || ! current_user_can( 'read_post', $id ) ) { return; }
        $attachment = get_post( $id );
        if ( ! $attachment || 'attachment' !== $attachment->post_type || ! wp_attachment_is_image( $id )
            || '' !== $attachment->post_password || 'publish' !== get_post_status( $attachment ) ) { return; }
        $size = $attrs['sizeSlug'] ?? 'full';
        if ( wp_get_attachment_url( $id ) !== $src ) {
            if ( $classic ) {
                $meta = wp_get_attachment_metadata( $id );
                foreach ( $meta['sizes'] ?? array() as $name => $item ) {
                    if ( ( $item['file'] ?? '' ) === basename( $src ) ) { $size = $name; break; }
                }
            }
            if ( ! is_string( $size ) || 'full' === $size || wp_get_attachment_image_url( $id, $size ) !== $src ) { return; }
        }
        $texts = get_post_meta( $id, '_wp_attachment_image_alt', false );
        $alt = is_array( $texts ) && 1 === count( $texts ) ? $texts[0] : null;
        if ( ! is_string( $alt ) || ! preg_match( '/^.{1,500}$/uD', $alt ) || trim( $alt ) !== $alt
            || preg_match( '/[\p{C}<>\[\]{}]/u', $alt ) || html_entity_decode( $alt, ENT_QUOTES | ENT_HTML5, 'UTF-8' ) !== $alt ) { return; }
        $this->offer( 'alt', $attachment->post_title ?: basename( $src ), '', $alt,
            array( array( $offset + $m[0][0][1] + 4, '', ' alt="' . esc_attr( $alt ) . '"' ) ) );
    }

    /** Map byte boundaries in decoded editor HTML back to the original JSON
     * string. Untouched text, slash escaping, Unicode and settings stay exact. */
    private static function json_boundaries( $token, $points ) {
        $positions = array();
        $offset = 1;
        $decoded = 0;
        $end = strlen( $token ) - 1;
        sort( $points, SORT_NUMERIC );
        foreach ( $points as $point ) {
            while ( $decoded < $point && $offset < $end ) {
                if ( '\\' !== $token[ $offset ] ) { ++$offset; ++$decoded; continue; }
                $width = 'u' === $token[ $offset + 1 ] ? 6 : 2;
                if ( 6 === $width && preg_match( '/^d[89ab]/i', substr( $token, $offset + 2, 4 ) ) ) { $width = 12; }
                $value = json_decode( '"' . substr( $token, $offset, $width ) . '"' );
                if ( ! is_string( $value ) ) { return null; }
                $offset += $width;
                $decoded += strlen( $value );
            }
            if ( $decoded !== $point ) { return null; }
            $positions[ $point ] = $offset;
        }
        return $positions;
    }

    /** Restrict classic HTML and Elementor text editors to complete, balanced
     * editorial tags. Never infer offsets inside shortcodes, scripts or forms. */
    private function rich_text( $html, $base, $token = null ) {
        if ( strlen( $html ) > 262144 || preg_match( '/[\[\]{}]|<!--|<\?/u', $html ) ) { return false; }
        $stack = array();
        $events = array();
        $cursor = 0;
        while ( false !== ( $start = strpos( $html, '<', $cursor ) ) ) {
            $end = strpos( $html, '>', $start );
            if ( false === $end || $end - $start > 8192 || count( $stack ) > 48 || count( $events ) > 1000 ) { return false; }
            $tag = substr( $html, $start, $end + 1 - $start );
            if ( ! preg_match( '~^<(/?)(h[1-6]|p|br|div|span|img|a|strong|em|i|b|u|s|small|mark|sup|sub|ul|ol|li|blockquote|figure|figcaption|section|article|hr)(?:\s+(?:[^"\'<>]|"[^"<>]*"|\'[^\'<>]*\')*)?/?>$~iD', $tag, $match )
                || preg_match( '/\s(?:on[a-z]+|contenteditable|data-(?:elementor|wp-|inrcy))\b/i', $tag ) ) { return false; }
            $cursor = $end + 1;
            $name = strtolower( $match[2] );
            if ( '/' === $match[1] ) {
                $entry = array_pop( $stack );
                if ( ! $entry || $entry[0] !== $name ) { return false; }
                if ( preg_match( '/^h[1-6]$/', $name ) ) {
                    $events[] = array( $entry[2] ? 'skip' : 'heading', $entry[1], $cursor - $entry[1] );
                }
                continue;
            }
            $skip = ( $stack && end( $stack )[2] ) || preg_match( '/\b(?:aria-hidden|hidden|decorative|presentation|role|screen-reader-text)\b|display\s*:\s*none|visibility\s*:\s*hidden/i', $tag );
            if ( 'img' === $name ) {
                if ( ! $skip ) { $events[] = array( 'image', $start, strlen( $tag ) ); }
            } elseif ( ! in_array( $name, array( 'hr', 'br' ), true ) ) {
                $stack[] = array( $name, $start, $skip );
            }
        }
        if ( $stack ) { return false; }
        $count = count( $this->changes );
        foreach ( $events as $event ) {
            list( $kind, $start, $length ) = $event;
            $fragment = substr( $html, $start, $length );
            if ( 'image' === $kind ) { $this->image( $fragment, $start, array(), true ); }
            elseif ( 'heading' === $kind ) { $this->heading( $fragment, $start ); }
            else { $this->levels = array(); }
        }
        $edits = array_slice( $this->patches, $count, null, true );
        $points = array();
        foreach ( $edits as $group ) {
            foreach ( $group as $patch ) { $points[] = $patch[0]; $points[] = $patch[0] + strlen( $patch[1] ); }
        }
        $positions = null === $token ? array() : self::json_boundaries( $token, $points );
        if ( null === $positions ) { throw new RuntimeException( 'Invalid editor boundaries.' ); }
        foreach ( $edits as $key => $group ) {
            foreach ( $group as $index => $patch ) {
                list( $start, $before, $after ) = $patch;
                if ( null !== $token ) {
                    $end = $positions[ $start + strlen( $before ) ];
                    $start = $positions[ $start ];
                    $before = substr( $token, $start, $end - $start );
                    $after = substr( wp_json_encode( $after ), 1, -1 );
                }
                $this->patches[ $key ][ $index ] = array( $base + $start, $before, $after );
            }
        }
        return true;
    }

    /** An exact same-site published permalink is proof. No guessed redirect,
     * query string, fragment, external address or remote HTTP request. */
    private function links( $html, $offset, $name = 'core/paragraph' ) {
        $origin = rtrim( home_url( '/' ), '/' ) . '/';
        if ( ! str_starts_with( $origin, 'https://' ) ) { return; }
        if ( 'core/paragraph' === $name ) {
            if ( ! preg_match( '~^\s*<p(?:\s[^<>]*)?>(?:[^<]|<a href="[^"<>]+">[^<>]*</a>)*</p>\s*$~uD', $html ) ) { return; }
            preg_match_all( '~<a href="(http://[^"<>?#\s]+)">([^<>]+)</a>~u', $html, $matches, PREG_SET_ORDER | PREG_OFFSET_CAPTURE );
        } else {
            // Only native static text with one literal URL. Never rewrite a
            // class, button label, list marker or block attribute.
            if ( ! self::static_label( html_entity_decode( $html, ENT_QUOTES | ENT_HTML5, 'UTF-8' ) ) ) { return; }
            $href = 'href="(http://[^"<>?#\s]+)"';
            if ( 'core/button' === $name ) {
                $class = 'class="wp-block-button__link(?: wp-element-button)?"';
                $pattern = '~^\s*<div class="wp-block-button">\s*<a (?|' . $class . ' ' . $href . '|' . $href . ' ' . $class . ')>([^<>]+)</a>\s*</div>\s*$~uD';
            } elseif ( 'core/list-item' === $name ) {
                $pattern = '~^\s*<li>[^<>]*<a ' . $href . '>([^<>]+)</a>[^<>]*</li>\s*$~uD';
            } else { return; }
            if ( ! preg_match( $pattern, $html, $match, PREG_OFFSET_CAPTURE ) ) { return; }
            $matches = array( $match );
        }
        foreach ( $matches as $match ) {
            $before = $match[1][0];
            $after = 'https' . substr( $before, 4 );
            if ( strlen( $after ) > 2048 || ! str_starts_with( $after, $origin ) || ! self::static_label( $match[2][0] ) ) { continue; }
            if ( ++$this->lookups > self::MAX_COUNT ) { return; }
            $id = url_to_postid( $after );
            $post = $id ? get_post( $id ) : null;
            if ( ! $post || ! in_array( $post->post_type, array( 'page', 'post' ), true ) || 'publish' !== $post->post_status
                || '' !== $post->post_password || get_permalink( $id ) !== $after ) { continue; }
            $this->offer( 'link', $match[2][0], $before, $after, array( array( $offset + $match[1][1] + 4, '', 's' ) ) );
        }
    }

    /** Child offsets are meaningful only inside known, static wrappers.
     * Leave the cover background, summary, citation and all delimiters alone. */
    private static function native_container( $block ) {
        $name = $block['blockName'];
        if ( ! in_array( $name, array( 'core/list', 'core/buttons', 'core/details', 'core/quote', 'core/cover' ), true ) ) { return false; }
        if ( isset( $block['attrs']['metadata']['visibility'] ) || isset( $block['attrs']['visibility'] ) ) { return false; }
        $parts = $block['innerContent'];
        $first = array_shift( $parts );
        $last = array_pop( $parts );
        if ( ! is_string( $first ) || ! is_string( $last ) || strlen( $first ) + strlen( $last ) > 16384 ) { return false; }
        foreach ( $parts as $part ) {
            if ( null !== $part && '' !== trim( $part ) ) { return false; }
        }
        $open = trim( $first );
        $close = trim( $last );
        if ( preg_match( '/[\[\]{}]|\x00/', html_entity_decode( $first . $last, ENT_QUOTES | ENT_HTML5, 'UTF-8' ) ) ) { return false; }
        if ( 'core/list' === $name || 'core/buttons' === $name ) {
            $required = 'core/list' === $name ? 'core/list-item' : 'core/button';
            foreach ( $block['innerBlocks'] as $child ) {
                if ( $required !== $child['blockName'] ) { return false; }
            }
            if ( 'core/buttons' === $name ) { return '<div class="wp-block-buttons">' === $open && '</div>' === $close; }
            return preg_match( '~^<(ul|ol)(?: class="wp-block-list")?>$~D', $open, $match ) && '</' . $match[1] . '>' === $close;
        }
        if ( 'core/details' === $name ) {
            return preg_match( '~^<details class="wp-block-details"(?: open)?>\s*<summary>[^<>]*</summary>$~D', $open ) && '</details>' === $close;
        }
        if ( 'core/quote' === $name ) {
            return '<blockquote class="wp-block-quote">' === $open && preg_match( '~^(?:<cite>[^<>]*</cite>\s*)?</blockquote>$~D', $close );
        }
        if ( ! empty( $block['attrs']['useFeaturedImage'] ) || '</div></div>' !== $close ) { return false; }
        return preg_match( '~^<div class="wp-block-cover(?: is-light| is-dark)?">\s*'
            . '(?:<span aria-hidden="true" class="wp-block-cover__background has-background-dim"></span>\s*)?'
            . '(?:<img class="wp-block-cover__image-background(?: wp-image-[1-9]\d*)?" alt="[^"<>]*" src="https://[^"<>\s]+" data-object-fit="cover"\s*/>\s*)?'
            . '<div class="wp-block-cover__inner-container">$~D', $open );
    }

    /** Accept only core blocks that round-trip exactly. The parser supplies
     * structure; all replacements are byte spans in the original document. */
    private function block( $block, $offset, $depth, $parent = null ) {
        if ( ++$this->visited > 5000 || $depth > 40 ) { return false; }
        $name = $block['blockName'];
        $attrs = $block['attrs'] ?? array();
        $html = $block['innerHTML'];
        if ( ! $name ) {
            if ( '' !== trim( $html ) && ! $this->rich_text( $html, $offset ) ) { $this->levels = array(); }
            return true;
        }
        if ( ! empty( $attrs['lock'] ) || ! empty( $attrs['templateLock'] ) || ! empty( $attrs['metadata']['bindings'] ) ) {
            $this->levels = array();
            return true;
        }
        $comment = get_comment_delimited_block_content( $name, $attrs, 'x' );
        $start = $offset + strpos( $comment, '-->' ) + 3;
        if ( $block['innerBlocks'] && ( in_array( $name, array( 'core/group', 'core/columns', 'core/column', 'core/media-text', 'core/gallery' ), true )
            || self::native_container( $block ) ) ) {
            $cursor = $start;
            $index = 0;
            foreach ( $block['innerContent'] as $literal ) {
                if ( is_string( $literal ) ) { $cursor += strlen( $literal ); continue; }
                $child = $block['innerBlocks'][ $index++ ];
                if ( ! $this->block( $child, $cursor, $depth + 1, $name ) ) { return false; }
                $cursor += strlen( serialize_block( $child ) );
            }
        } elseif ( ( 'core/buttons' === $parent && 'core/button' === $name ) || ( 'core/list' === $parent && 'core/list-item' === $name ) ) {
            // A second source for the URL or nested content is ambiguous.
            if ( ! $block['innerBlocks'] && ! $attrs ) { $this->links( $html, $start, $name ); }
        } elseif ( ! $block['innerBlocks'] && in_array( $name, array( 'core/freeform', 'core/gallery' ), true ) ) {
            if ( ! $this->rich_text( $html, $start ) ) { $this->levels = array(); }
        } elseif ( ! $block['innerBlocks'] && 'core/heading' === $name ) {
            $this->heading( $html, $start, $attrs, $offset );
        } elseif ( ! $block['innerBlocks'] && 'core/image' === $name ) {
            $this->image( $html, $start, $attrs );
        } elseif ( ! $block['innerBlocks'] && 'core/paragraph' === $name ) {
            $this->links( $html, $start );
            if ( false !== stripos( $html, '<img' ) ) { $this->rich_text( $html, $start ); }
        } elseif ( ! in_array( $name, array( 'core/spacer', 'core/separator', 'core/list', 'core/buttons' ), true ) ) {
            $this->levels = array();
        }
        return true;
    }

    private function content( $raw ) {
        if ( ! has_blocks( $raw ) ) {
            return $this->rich_text( $raw, 0 );
        }
        if ( substr_count( $raw, '<!-- wp:' ) > 5000 ) { return false; }
        $blocks = parse_blocks( $raw );
        $offset = 0;
        foreach ( $blocks as $block ) {
            $exact = serialize_block( $block );
            if ( substr( $raw, $offset, strlen( $exact ) ) !== $exact || ! $this->block( $block, $offset, 0 ) ) { return false; }
            $offset += strlen( $exact );
        }
        return $offset === strlen( $raw );
    }

    /** The signed inverse contains only the edited spans and is bound to the
     * exact post and builder projection. The opaque token can be recovered
     * with GET if the original POST response was lost. */
    private static function history( $raw, $fingerprint ) {
        if ( ! is_string( $raw ) || strlen( $raw ) > 1048576 ) { return null; }
        $record = json_decode( $raw, true );
        if ( ! is_array( $record ) || ! is_string( $record['signature'] ?? null ) ) { return null; }
        $signature = $record['signature'];
        unset( $record['signature'] );
        if ( ! hash_equals( hash_hmac( 'sha256', wp_json_encode( $record ), wp_salt( 'auth' ) ), $signature )
            || ( $record['after'] ?? null ) !== $fingerprint || empty( $record['inverse'] ) ) { return null; }
        return $record;
    }

    private static function snapshot( $id, $type, $lock = false, $plan_required = true ) {
        global $wpdb;
        $post = $lock
            ? $wpdb->get_row( $wpdb->prepare( "SELECT ID, post_author, post_type, post_status, post_password, post_modified, post_modified_gmt, post_title, post_content FROM {$wpdb->posts} WHERE ID=%d FOR UPDATE", $id ), ARRAY_A )
            : $wpdb->get_row( $wpdb->prepare( "SELECT ID, post_author, post_type, post_status, post_password, post_modified, post_modified_gmt, post_title, post_content FROM {$wpdb->posts} WHERE ID=%d", $id ), ARRAY_A );
        if ( $wpdb->last_error ) { return self::error( 'storage_failed', 503 ); }
        if ( ! $post || $post['post_type'] !== $type ) { return self::error( 'not_found', 404 ); }
        $rows = $lock
            ? $wpdb->get_results( $wpdb->prepare( "SELECT meta_id, meta_key, meta_value FROM {$wpdb->postmeta} WHERE post_id=%d AND meta_key IN ('_elementor_edit_mode','_elementor_data','_inrcy_structure_undo_v1') ORDER BY meta_id FOR UPDATE", $id ), ARRAY_A )
            : $wpdb->get_results( $wpdb->prepare( "SELECT meta_id, meta_key, meta_value FROM {$wpdb->postmeta} WHERE post_id=%d AND meta_key IN ('_elementor_edit_mode','_elementor_data','_inrcy_structure_undo_v1') ORDER BY meta_id", $id ), ARRAY_A );
        if ( ! is_array( $rows ) || $wpdb->last_error ) { return self::error( 'storage_failed', 503 ); }
        $by_key = array();
        $valid = 'publish' === $post['post_status'] && '' === $post['post_password'];
        foreach ( $rows as $row ) {
            if ( isset( $by_key[ $row['meta_key'] ] ) || ! is_string( $row['meta_value'] ) ) { $valid = false; }
            $by_key[ $row['meta_key'] ] = $row;
        }
        $history_row = $by_key[ self::HISTORY ] ?? null;
        unset( $by_key[ self::HISTORY ] );
        $builder = 'builder' === ( $by_key['_elementor_edit_mode']['meta_value'] ?? '' );
        $document = $builder ? ( $by_key['_elementor_data']['meta_value'] ?? '' ) : $post['post_content'];
        $fingerprint = hash( 'sha256', serialize( array( get_current_blog_id(), $post, $by_key ) ) );
        $valid = $valid && ( ! $builder || did_action( 'elementor/loaded' ) ) && is_string( $document ) && '' !== $document
            && strlen( $document ) <= self::MAX_BYTES && preg_match( '//u', $document );
        $plan = new self();
        if ( $valid && $plan_required ) {
            try {
                $supported = $builder ? $plan->elementor( $document ) : $plan->content( $document );
            } catch ( Throwable $error ) { $supported = false; }
            if ( ! $supported ) { $plan = new self(); }
        }
        $history = $valid && $history_row ? self::history( $history_row['meta_value'], $fingerprint ) : null;
        $undo = $history ? hash( 'sha256', $history_row['meta_value'] ) : null;
        // Bind all proposals, including library alt text and exact permalinks.
        // SEO title/description metadata is intentionally outside this revision.
        $revision = hash( 'sha256', serialize( array( $fingerprint, $history_row, $plan->changes ) ) );
        return array(
            'revision' => $revision, 'changes' => $plan->changes, 'patches' => $plan->patches, 'undo' => $undo,
            'history' => $history, 'history_row' => $history_row, 'fingerprint' => $fingerprint, 'raw' => $document,
            'builder' => $builder, 'data' => $by_key['_elementor_data'] ?? null, 'post' => $post, 'valid' => $valid,
        );
    }

    private static function transform( $raw, $patches ) {
        usort( $patches, static function ( $a, $b ) { return $a[0] <=> $b[0]; } );
        $inverse = array();
        $next = '';
        $cursor = 0;
        foreach ( $patches as $patch ) {
            list( $offset, $before, $after ) = $patch;
            if ( $offset < $cursor || $offset > strlen( $raw ) || substr( $raw, $offset, strlen( $before ) ) !== $before ) { return null; }
            $next .= substr( $raw, $cursor, $offset - $cursor );
            $inverse[] = array( strlen( $next ), $after, $before );
            $next .= $after;
            $cursor = $offset + strlen( $before );
        }
        $next .= substr( $raw, $cursor );
        return $next !== $raw && strlen( $next ) <= self::MAX_BYTES ? array( $next, $inverse ) : null;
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
        if ( strlen( $request->get_body() ) > 8192 ) { return self::error( 'request_limit', 413 ); }
        $input = $request->get_json_params();
        if ( ! is_array( $input ) || 2 !== count( $input ) || ! is_string( $input['revision'] ?? null )
            || ! preg_match( '/^[a-f0-9]{64}$/D', $input['revision'] ) ) { return self::error( 'invalid_request' ); }
        $undo = array_key_exists( 'undo', $input );
        if ( $undo ) {
            if ( ! is_string( $input['undo'] ) || ! preg_match( '/^[a-f0-9]{64}$/D', $input['undo'] ) ) { return self::error( 'invalid_request' ); }
        } else {
            $keys = $input['keys'] ?? null;
            if ( ! is_array( $keys ) || ! $keys || count( $keys ) > self::MAX_COUNT
                || array_keys( $keys ) !== range( 0, count( $keys ) - 1 ) ) { return self::error( 'invalid_request' ); }
            foreach ( $keys as $key ) {
                if ( ! is_string( $key ) || ! preg_match( '/^(?:heading|alt|link):[0-9]{1,3}$/D', $key ) ) { return self::error( 'invalid_request' ); }
            }
            if ( count( array_unique( $keys ) ) !== count( $keys ) ) { return self::error( 'invalid_request' ); }
        }
        if ( ! self::transactional() || false === $wpdb->query( 'START TRANSACTION' ) ) { return self::error( 'storage_failed', 503 ); }
        $committed = false;
        try {
            $state = self::snapshot( $id, $type, true );
            if ( is_wp_error( $state ) ) { return $state; }
            if ( ! $state['valid'] || ! hash_equals( $state['revision'], $input['revision'] ) ) { return self::error( 'conflict', 409 ); }
            $permission = self::allowed( $id, $type, true );
            if ( is_wp_error( $permission ) ) { return $permission; }
            if ( $undo ) {
                if ( ! $state['undo'] || ! hash_equals( $state['undo'], $input['undo'] ) ) { return self::error( 'conflict', 409 ); }
                $patches = $state['history']['inverse'];
                $keys = $state['history']['keys'];
            } else {
                $patches = array();
                foreach ( $keys as $key ) {
                    if ( ! isset( $state['patches'][ $key ] ) ) { return self::error( 'invalid_selection', 422 ); }
                    array_push( $patches, ...$state['patches'][ $key ] );
                }
            }
            $change = self::transform( $state['raw'], $patches );
            if ( ! $change ) { return self::error( 'invalid_selection', 422 ); }
            list( $next, $inverse ) = $change;
            if ( $undo && hash( 'sha256', $next ) !== $state['history']['original'] ) { return self::error( 'conflict', 409 ); }
            if ( $state['builder'] ) {
                if ( ! did_action( 'elementor/loaded' ) || ! is_array( json_decode( $next ) ) ) { return self::error( 'not_supported', 422 ); }
                $written = $wpdb->query( $wpdb->prepare(
                    "UPDATE {$wpdb->postmeta} SET meta_value=%s WHERE meta_id=%d AND post_id=%d AND meta_key='_elementor_data' AND BINARY meta_value=BINARY %s",
                    $next, (int) $state['data']['meta_id'], $id, $state['raw']
                ) );
            } else {
                $written = $wpdb->query( $wpdb->prepare(
                    "UPDATE {$wpdb->posts} SET post_content=%s, post_modified=%s, post_modified_gmt=%s WHERE ID=%d AND BINARY post_content=BINARY %s",
                    $next, current_time( 'mysql' ), current_time( 'mysql', true ), $id, $state['raw']
                ) );
            }
            if ( 1 !== $written ) { return self::error( 'conflict', 409 ); }
            $fresh = self::snapshot( $id, $type, true, false );
            $mutable = $state['builder'] ? array() : array_flip( array( 'post_content', 'post_modified', 'post_modified_gmt' ) );
            if ( is_wp_error( $fresh ) || $fresh['raw'] !== $next || $fresh['builder'] !== $state['builder'] || ! $fresh['valid']
                || array_diff_key( $fresh['post'], $mutable ) !== array_diff_key( $state['post'], $mutable ) ) { return self::error( 'verification_failed', 500 ); }
            $record = array(
                'version' => 1, 'nonce' => wp_generate_uuid4(), 'after' => $fresh['fingerprint'], 'keys' => $keys,
                'inverse' => $undo ? null : $inverse, 'original' => hash( 'sha256', $state['raw'] ),
            );
            $record['signature'] = hash_hmac( 'sha256', wp_json_encode( $record ), wp_salt( 'auth' ) );
            $raw = wp_json_encode( $record );
            if ( ! $raw || strlen( $raw ) > 1048576 ) { return self::error( 'write_failed', 500 ); }
            $prior = $state['history_row'];
            $saved = $prior
                ? $wpdb->query( $wpdb->prepare( "UPDATE {$wpdb->postmeta} SET meta_value=%s WHERE meta_id=%d AND post_id=%d AND meta_key=%s AND BINARY meta_value=BINARY %s", $raw, (int) $prior['meta_id'], $id, self::HISTORY, $prior['meta_value'] ) )
                : $wpdb->insert( $wpdb->postmeta, array( 'post_id' => $id, 'meta_key' => self::HISTORY, 'meta_value' => $raw ), array( '%d', '%s', '%s' ) );
            if ( 1 !== $saved ) { return self::error( 'write_failed', 500 ); }
            $verified = self::snapshot( $id, $type, true );
            if ( is_wp_error( $verified ) || $verified['fingerprint'] !== $fresh['fingerprint'] || $verified['history_row']['meta_value'] !== $raw
                || $undo === (bool) $verified['undo'] || false === $wpdb->query( 'COMMIT' ) ) { return self::error( 'verification_failed', 500 ); }
            $committed = true;
        } catch ( Throwable $error ) {
            return self::error( 'write_failed', 500 );
        } finally {
            if ( ! $committed ) { $wpdb->query( 'ROLLBACK' ); }
        }
        if ( $state['builder'] ) { INRCY_Elementor::invalidate( $id ); }
        else {
            clean_post_cache( $id );
            wp_cache_delete( $id, 'post_meta' );
            if ( function_exists( 'rocket_clean_post' ) ) { rocket_clean_post( $id ); }
            if ( function_exists( 'w3tc_flush_post' ) ) { w3tc_flush_post( $id ); }
            if ( function_exists( 'wpfc_clear_post_cache_by_id' ) ) { wpfc_clear_post_cache_by_id( $id ); }
            do_action( 'litespeed_purge_post', $id );
        }
        $check = self::snapshot( $id, $type );
        if ( is_wp_error( $check ) || $check['revision'] !== $verified['revision'] ) { return self::error( 'verification_failed', 500 ); }
        $result = array( 'version' => 1, 'revision' => $check['revision'], 'applied' => $keys );
        if ( ! $undo ) { $result['undo'] = $check['undo']; }
        return $result;
    }
}
add_action( 'rest_api_init', array( 'INRCY_Structure', 'register' ) );
