<?php
/** Allowlisted, reversible typography and colors for one Elementor widget. */
if ( ! defined( 'ABSPATH' ) ) { exit; }

final class INRCY_Appearance {
    use INRCY_Widget_Overrides;

    const KEY = '_inrcy_appearance_v1';
    const ROUTE = 'appearance';
    const FIELD = 'style';
    const RESET = null;
    const MAX_ITEMS = 100;
    // Same local stacks as the Design presets. Never accept a CSS family,
    // stylesheet URL or font download from a document or request.
    const FONTS = array(
        'sans' => 'system-ui,sans-serif',
        'serif' => 'Georgia,serif',
        'rounded' => '"Trebuchet MS",system-ui,sans-serif',
        'neo' => '"Arial Narrow",Arial,sans-serif',
    );

    /** A complete replacement, never a CSS string. Canonical field order
     * makes a reordered request a no-op and keeps undo comparisons exact. */
    protected static function normalize( $value ) {
        $fields = array( 'color', 'background', 'fontSize', 'align', 'lineHeight', 'font' );
        if ( ! is_array( $value ) || ! $value || array_diff( array_keys( $value ), $fields ) ) { return null; }
        $style = array();
        foreach ( $fields as $key ) {
            if ( ! array_key_exists( $key, $value ) ) { continue; }
            $entry = $value[ $key ];
            if ( 'color' === $key || 'background' === $key ) {
                if ( ! is_string( $entry ) || ! preg_match( '/^#[0-9a-fA-F]{6}$/D', $entry ) ) { return null; }
                $entry = strtolower( $entry );
            } elseif ( 'fontSize' === $key ) {
                if ( ! is_int( $entry ) || $entry < 12 || $entry > 96 ) { return null; }
            } elseif ( 'lineHeight' === $key ) {
                if ( ! is_int( $entry ) || $entry < 100 || $entry > 220 ) { return null; }
            } elseif ( 'font' === $key ) {
                if ( ! is_string( $entry ) || ! isset( self::FONTS[ $entry ] ) ) { return null; }
            } elseif ( ! in_array( $entry, array( 'left', 'center', 'right' ), true ) ) { return null; }
            $style[ $key ] = $entry;
        }
        return $style;
    }

    private static function luminance( $color ) {
        $light = 0;
        foreach ( array( 0.2126, 0.7152, 0.0722 ) as $index => $weight ) {
            $v = hexdec( substr( $color, 1 + 2 * $index, 2 ) ) / 255;
            $light += $weight * ( $v <= 0.04045 ? $v / 12.92 : pow( ( $v + 0.055 ) / 1.055, 2.4 ) );
        }
        return $light;
    }

    // Validate new writes without invalidating older, reversible snapshots.
    protected static function allowed_value( $value ) {
        if ( ! isset( $value['color'], $value['background'] ) ) { return true; }
        $a = self::luminance( $value['color'] );
        $b = self::luminance( $value['background'] );
        return ( max( $a, $b ) + 0.05 ) / ( min( $a, $b ) + 0.05 ) >= 4.5;
    }

    // Match widgetProfiles in wordpressWidgetStyle.ts. Scope typography to
    // labels and their inline formatting, not to icons or numeric controls.
    private static function profile( $kind ) {
        return match ( $kind ) {
            'button' => array( 'text' => '.elementor-button-text', 'surface' => '.elementor-button', 'align' => '.elementor-button-wrapper' ),
            'icon-list' => array( 'text' => '.elementor-icon-list-text', 'surface' => '.elementor-icon-list-items',
                'justify' => '.elementor-icon-list-item,.elementor-icon-list-item>a' ),
            'testimonial' => array( 'text' => '.elementor-testimonial-content,.elementor-testimonial-name,.elementor-testimonial-job', 'surface' => '.elementor-testimonial-wrapper' ),
            'call-to-action' => array( 'text' => '.elementor-cta__title,.elementor-cta__description,.elementor-cta__button',
                'surface' => '.elementor-cta__content,.elementor-cta__button', 'align' => '.elementor-cta__content,.elementor-cta__button-wrapper' ),
            'alert' => array( 'text' => '.elementor-alert-title,.elementor-alert-description', 'surface' => '.elementor-alert' ),
            'counter' => array( 'text' => '.elementor-counter-title', 'surface' => '.elementor-counter-title' ),
            'flip-box' => array( 'text' => '.elementor-flip-box__layer__title,.elementor-flip-box__layer__description,.elementor-flip-box__button',
                'surface' => '.elementor-flip-box__layer__inner,.elementor-flip-box__button', 'align' => '.elementor-flip-box__layer__inner' ),
            'tabs', 'accordion', 'toggle' => array( 'text' => '.elementor-tab-title,.elementor-tab-content', 'surface' => '.elementor-tab-title,.elementor-tab-content' ),
            'testimonial-carousel', 'reviews' => array( 'text' => '.elementor-testimonial__text,.elementor-testimonial__name,.elementor-testimonial__title',
                'surface' => '.elementor-testimonial' ),
            'price-list' => array( 'text' => '.elementor-price-list-title,.elementor-price-list-description', 'surface' => '.elementor-price-list-text' ),
            'slides' => array( 'text' => '.elementor-slide-heading,.elementor-slide-description,.elementor-slide-button',
                'surface' => '.swiper-slide-contents,.elementor-slide-button', 'align' => '.swiper-slide-contents' ),
            'progress' => array( 'text' => '.elementor-title,.elementor-progress-text', 'surface' => '.elementor-title,.elementor-progress-text' ),
            'divider' => array( 'text' => '.elementor-divider__text', 'surface' => '.elementor-divider__text' ),
            'star-rating' => array( 'text' => '.elementor-star-rating__title', 'surface' => '.elementor-star-rating__title' ),
            default => null,
        };
    }

    protected static function style_rule( $selector, $owner, $value, $kind ) {
        $profile = self::profile( $kind );
        $css = '';
        if ( ! $profile && isset( $value['background'] ) ) {
            $css = $selector . ',' . $selector . '>.elementor-widget-container{background-color:' . $value['background'] . '!important}';
        }
        $rules = array();
        if ( isset( $value['color'] ) ) { $rules[] = 'color:' . $value['color'] . '!important'; }
        if ( isset( $value['fontSize'] ) ) { $rules[] = 'font-size:' . $value['fontSize'] . 'px!important'; }
        if ( isset( $value['align'] ) ) { $rules[] = 'text-align:' . $value['align'] . '!important'; }
        if ( isset( $value['lineHeight'] ) ) { $rules[] = 'line-height:' . $value['lineHeight'] . '%!important'; }
        if ( isset( $value['font'] ) ) { $rules[] = 'font-family:' . self::FONTS[ $value['font'] ] . '!important'; }
        if ( $profile ) {
            $scope = ':not([data-elementor-id],' . $owner . ' [data-elementor-id] *,' . $owner . ' .elementor-widget .elementor-widget *)';
            $child = static fn( $targets ) => $selector . ' :is(' . $targets . ')' . $scope;
            if ( isset( $value['background'] ) ) {
                $css .= $child( $profile['surface'] ) . '{background-color:' . $value['background'] . '!important}';
            }
            if ( $rules ) {
                $text = $profile['text'];
                $labels = $child( $text . ',:is(' . $text . ') :is(a,span,strong,b,em,u,small,mark,p,li)' );
                $skip = ':not(.elementor-icon,.elementor-icon *,.elementor-button-icon,.elementor-button-icon *,.elementor-accordion-icon,.elementor-accordion-icon *,.elementor-toggle-icon,.elementor-toggle-icon *,svg,svg *,.elementor-screen-only)';
                $css .= $labels . $skip . '{' . implode( ';', $rules ) . '}';
            }
            if ( isset( $value['align'], $profile['align'] ) ) {
                $css .= $child( $profile['align'] ) . '{text-align:' . $value['align'] . '!important}';
            }
            if ( isset( $value['align'], $profile['justify'] ) ) {
                $justify = array( 'left' => 'flex-start', 'center' => 'center', 'right' => 'flex-end' );
                $css .= $child( $profile['justify'] ) . '{justify-content:' . $justify[ $value['align'] ] . '!important}';
            }
        } elseif ( $rules ) {
            $text = ':is(.elementor-widget-container,.elementor-heading-title,.elementor-icon-box-title,.elementor-icon-box-description,.elementor-image-box-title,.elementor-image-box-description,p,h1,h2,h3,h4,h5,h6,li,ul,ol,blockquote,span,a,strong,b,em,u,small,mark)'
                . ':not(.elementor-icon-box-icon,.elementor-icon-box-icon *,.elementor-image-box-img,.elementor-image-box-img *)';
            $css .= $selector . ',' . $selector . ' ' . $text . ':not(' . $owner . ' [data-elementor-id] *){' . implode( ';', $rules ) . '}';
        }
        return $css;
    }
}
add_action( 'rest_api_init', array( 'INRCY_Appearance', 'register' ) );
add_action( 'wp_enqueue_scripts', array( 'INRCY_Appearance', 'enqueue' ), PHP_INT_MAX );
