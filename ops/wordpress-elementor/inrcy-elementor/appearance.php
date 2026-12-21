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

    protected static function style_rule( $selector, $owner, $value ) {
        $css = '';
        if ( isset( $value['background'] ) ) {
            $css = $selector . ',' . $selector . '>.elementor-widget-container{background-color:' . $value['background'] . '!important}';
        }
        $rules = array();
        if ( isset( $value['color'] ) ) { $rules[] = 'color:' . $value['color'] . '!important'; }
        if ( isset( $value['fontSize'] ) ) { $rules[] = 'font-size:' . $value['fontSize'] . 'px!important'; }
        if ( isset( $value['align'] ) ) { $rules[] = 'text-align:' . $value['align'] . '!important'; }
        if ( isset( $value['lineHeight'] ) ) { $rules[] = 'line-height:' . $value['lineHeight'] . '%!important'; }
        if ( isset( $value['font'] ) ) { $rules[] = 'font-family:' . self::FONTS[ $value['font'] ] . '!important'; }
        if ( $rules ) {
            $text = ':is(.elementor-widget-container,.elementor-heading-title,.elementor-icon-box-title,.elementor-icon-box-description,.elementor-image-box-title,.elementor-image-box-description,p,h1,h2,h3,h4,h5,h6,li,ul,ol,blockquote,span,a,strong,b,em,u,small,mark)'
                . ':not(.elementor-icon-box-icon,.elementor-icon-box-icon *,.elementor-image-box-img,.elementor-image-box-img *)';
            $css .= $selector . ',' . $selector . ' ' . $text . ':not(' . $owner . ' [data-elementor-id] *){' . implode( ';', $rules ) . '}';
        }
        return $css;
    }
}
add_action( 'rest_api_init', array( 'INRCY_Appearance', 'register' ) );
add_action( 'wp_enqueue_scripts', array( 'INRCY_Appearance', 'enqueue' ), PHP_INT_MAX );
