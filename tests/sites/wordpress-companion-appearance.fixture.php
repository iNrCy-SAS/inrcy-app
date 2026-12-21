<?php
/** Reuse the same isolated transaction, permission and rendering checks as spacing. */
define('INRCY_APPEARANCE_TEST', true);
require __DIR__.'/wordpress-companion-spacing.fixture.php';

function style_widget($style, $widget='heading1', $before=null) {
    return route(['revision'=>($before??route())['revision'], 'widget'=>$widget, 'style'=>$style, 'confirm'=>true]);
}
function restore_style($state) {
    return route(['revision'=>$state['revision'],'undo'=>true,'confirm'=>true]);
}
$style=['color'=>'#112233','background'=>'#abcdea','fontSize'=>24,'align'=>'center','lineHeight'=>140];
if ($scenario==='schema') {
    $base=['revision'=>$initial['revision'],'widget'=>'heading1','confirm'=>true];
    foreach ([[],true,false,0,'#000000',['#abc'],['color'=>'#fff'],['color'=>'#ffffff'."\n"],['background'=>'#12345678'],
        ['color'=>'#ff0000!important;'],['color'=>'#777777','background'=>'#ffffff'],['background'=>'url(https://example.invalid)'],['css'=>'color:blue'],['fontSize'=>null],
        ['fontSize'=>'24'],['fontSize'=>11],['fontSize'=>96.5],['fontSize'=>97],['align'=>'justify'],['align'=>['left']],
        ['font'=>'Arial'],['font'=>null],['font'=>''],['font'=>['sans']],['font'=>'serif;display:none'],['font'=>'url(https://example.invalid)'],
        ['lineHeight'=>99],['lineHeight'=>221],['lineHeight'=>'140'],['lineHeight'=>false],['gap'=>16]+$style] as $wrong) {
        rejected(style_widget($wrong),'invalid_request');
    }
    rejected(route($base),'invalid_request');
    rejected(route($base+['gap'=>0]),'invalid_request');
    rejected(route($base+['undo'=>true,'style'=>null]),'invalid_request');
    rejected(route(['confirm'=>1,'style'=>$style]+$base),'invalid_request');
    rejected(route(['widget'=>'a"]{}','style'=>$style]+$base),'invalid_request');
    rejected(style_widget(null),'conflict',409);
    check(!$wpdb->writes && !$purges,'invalid input must not write or purge');
} elseif ($scenario==='bounds') {
    $design=json_decode(file_get_contents(dirname(__DIR__,2).'/ops/wordpress-elementor/inrcy-elementor/design.json'),true);
    check(INRCY_Appearance::FONTS===$design['options']['font'],'static font stacks are identical to the Design presets');
    foreach(INRCY_Appearance::FONTS as $name=>$stack){
        $applied=style_widget(['font'=>$name]);
        check($applied['values']->heading1===['font'=>$name] && str_contains(render(),'font-family:'.$stack.'!important'),'preset only');
        check(!str_contains(render(),'url(') && !str_contains(render(),'@import'),'no remote font');
        restore_style($applied);
        check(render()==='','exact undo of font');
    }
    foreach ([['fontSize'=>12,'align'=>'left','lineHeight'=>100],['fontSize'=>96,'align'=>'right','lineHeight'=>220]] as $v) {
        check(style_widget($v)['values']->heading1===$v,'inclusive endpoints');
    }
    $canonical=style_widget(array_reverse(['background'=>'#ABCDEA']+$style));
    check($canonical['values']->heading1===$style,'hex normalization and deterministic order');
    rejected(style_widget(array_reverse($style)),'conflict',409);
    $replaced=style_widget(['color'=>'#000000']);
    check($replaced['values']->heading1===['color'=>'#000000'] && !str_contains(render(),'font-size:'),'full replacement');
    $background=style_widget(['background'=>'#ffffff']);
    check(!str_contains(render(),':is(') && str_contains(render(),'background-color:#ffffff!important'),'background only');
} elseif ($scenario==='scope') {
    foreach (['logged','edit_post','publish_pages'] as $cap) {
        $caps[$cap]=false;
        rejected(route(),'forbidden',403);
        rejected(style_widget($style,'heading1',$initial),'forbidden',403);
        rejected($routes['pages'][1]['permission_callback'](new Request([])),'forbidden',403);
        $caps[$cap]=true;
    }
    $caps['locked']=true;
    rejected(style_widget($style),'locked',409);
    $caps['locked']=false;
    $nodes[]=widget('template','template',[]);
    $nodes[count($nodes)-1]['elements'][]=widget('nested','heading',['title'=>'Shared heading']);
    $wpdb->rows[1]['meta_value']=wp_json_encode($nodes);
    foreach (['missing','mixed','global1','shortcode','empty1','button1','dynamic','other','child','container','nested'] as $widget) {
        rejected(style_widget($style,$widget),'invalid_widget',422);
    }
    check(!$wpdb->writes && !$purges,'only authorized static widgets may change');
} elseif ($scenario==='boxes') {
    style_widget($style,'icon1');
    $both=style_widget(['align'=>'left'],'image1');
    check((array)$both['values']===['icon1'=>$style,'image1'=>['align'=>'left']],'one static field is sufficient');
    $output['css']=render();
    $nodes[1]['settings']['description_text']='{{dynamic}}';
    $wpdb->rows[1]['meta_value']=wp_json_encode($nodes);
    check(!str_contains(render(),'[data-id="icon1"]') && str_contains(render(),'[data-id="image1"]'),'no transfer to dynamic content');
    $nodes[1]['widgetType']='image-box';
    $nodes[1]['settings']['description_text']='New type';
    $wpdb->rows[1]['meta_value']=wp_json_encode($nodes);
    check(!str_contains(render(),'[data-id="icon1"]'),'no transfer to replacement widget');
} elseif ($scenario==='css') {
    $saved=style_widget($style);
    $output['css']=render();
    check($saved['canUndo'] && (array)$saved['values']===['heading1'=>$style],'single widget');
    check($wpdb->post===$post && array_slice($wpdb->rows,0,2)===$original,'source, theme and content intact');
    $reset=style_widget(null);
    check(render()==='' && wp_json_encode($reset['values'])==='{}','explicit reset clears the rule');
    restore_style($reset);
    check(render()===$output['css'],'undo restores the exact rule');
} elseif ($scenario==='undo') {
    $first=style_widget($style);
    $both=style_widget(['align'=>'left'],'123');
    check((array)$both['values']===['heading1'=>$style,123=>['align'=>'left']],'heading and text-editor independent');
    $reset=style_widget(null);
    check(wp_json_encode($reset['values'])==='{"123":{"align":"left"}}','numeric widget IDs stay object keys');
    $restored=restore_style(route());
    check(!$restored['canUndo'] && (array)$restored['values']===(array)$both['values'] && $restored['revision']!==$both['revision'],'undo after reload with fresh revision');
    rejected(restore_style($restored),'conflict',409);
    rejected(style_widget(null,'heading1',$first),'conflict',409);
    check($wpdb->writes===4,'no replay');
} elseif ($scenario==='storage') {
    foreach (['write'=>'write_failed','corrupt'=>'verification_failed','commit'=>'verification_failed'] as $failure=>$code) {
        $wpdb->failure=$failure;
        rejected(style_widget($style),$code,500);
        check($wpdb->rows===$original && !$purges,'rollback on failure');
    }
    $wpdb->failure='';
    $current=style_widget($style);
    $wpdb->failure='cas';
    rejected(style_widget(null),'write_failed',500);
    check(route()['revision']===$current['revision'],'concurrent write preserved');
    $wpdb->onLock=static function($db){$db->rows[1]['meta_value']=str_replace('heading1','new_widget',$db->rows[1]['meta_value']);};
    rejected(restore_style($current),'conflict',409);
    check(render()==='' && !route()['canUndo'],'no stale rule after ownership change');
} elseif ($scenario==='public') {
    style_widget($style);
    foreach (['admin','archive','ajax','404','feed','embed','customize','preview'] as $mode) check(render()==='','skip '.$mode);
    $mode='';
    $wpdb->post['post_password']='confidential';
    check(render()==='','not on a protected document');
    $wpdb->post=$post;
    $nodes[0]['settings']['__dynamic__']=['title'=>'changed'];
    $wpdb->rows[1]['meta_value']=wp_json_encode($nodes);
    check(render()==='' && !route()['canUndo'],'stop styling dynamic widgets');
    $wpdb->rows[1]=$original[1];
    $wpdb->rows[2]['meta_value']=str_replace('#112233','#112233;display:none',$wpdb->rows[2]['meta_value']);
    check(render()==='','tampered metadata must never be rendered');
    rejected(route(),'not_supported',422);
} else throw new Exception('Unknown scenario');
echo json_encode($output);
