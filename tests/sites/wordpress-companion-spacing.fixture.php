<?php
/** Offline simulation of permissions, hooks and transaction failures. */
define('ABSPATH',__DIR__.'/');define('ARRAY_A','ARRAY_A');
$scenario=$argv[1]??'';
$module=defined('INRCY_APPEARANCE_TEST')?'appearance':'spacing';
$metaKey='_inrcy_'.$module.'_v1';
function check($ok,$why){if(!$ok)throw new Exception($why);}
class WP_Error{function __construct(public $code,public $message,public $data){}}
function is_wp_error($v){return $v instanceof WP_Error;}
function __($s,$domain){return $s;}
function rejected($v,$code,$status=400){check(is_wp_error($v)&&$v->code==='inrcy_'.$GLOBALS['module'].'_'.$code&&$v->data['status']===$status,'expected '.$code.' got '.json_encode($v));}
function add_action($name,$callback,$priority=10){$GLOBALS['hooks'][$name]=$callback;}
function register_rest_route($namespace,$route,$handlers){
    $collection=explode('/',$route)[1];
    check($namespace==='inrcy-site/v1'&&preg_match('~^'.$route.'$~D','/'.$collection.'/12/'.$GLOBALS['module']),'private widget endpoint');
    $GLOBALS['routes'][$collection]=$handlers;
}
$caps=['logged'=>true,'edit_post'=>true,'publish_pages'=>true,'publish_posts'=>true,'loaded'=>true,'locked'=>false];
$purges=[];$mode='';$queried=12;$css='';
function current_user_can($cap,...$args){return $GLOBALS['caps'][$cap]??false;}
function is_user_logged_in(){return $GLOBALS['caps']['logged'];}
function get_post($id){return $id===12?(object)$GLOBALS['wpdb']->post:null;}
function get_post_type_object($type){return (object)['cap'=>(object)['publish_posts'=>$type==='page'?'publish_pages':'publish_posts']];}
function get_current_blog_id(){return 1;}
function wp_check_post_lock($id){return $GLOBALS['caps']['locked'];}
function wp_json_encode($v){return json_encode($v);}
function wp_generate_uuid4(){return bin2hex(random_bytes(16));}
function wp_strip_all_tags($text,$break=false){return strip_tags($text);}
function clean_post_cache($id){$GLOBALS['purges'][]=$id;}
function wp_cache_delete($id,$group){check($group==='post_meta','targeted metadata purge');}
function do_action(...$args){}
function did_action($name){return $name==='elementor/loaded'&&$GLOBALS['caps']['loaded'];}
function get_post_meta($id,$key,$single){
    check($id===12&&$single===false,'targeted metadata read');
    return array_column(array_filter($GLOBALS['wpdb']->rows,static fn($r)=>$r['meta_key']===$key),'meta_value');
}
function is_admin(){return $GLOBALS['mode']==='admin';}
function wp_doing_ajax(){return $GLOBALS['mode']==='ajax';}
function is_singular($types){return $GLOBALS['mode']!=='archive';}
function is_feed(){return $GLOBALS['mode']==='feed';}
function is_preview(){return $GLOBALS['mode']==='preview';}
function is_customize_preview(){return $GLOBALS['mode']==='customize';}
function is_404(){return $GLOBALS['mode']==='404';}
function is_embed(){return $GLOBALS['mode']==='embed';}
function get_queried_object_id(){return $GLOBALS['queried'];}
function wp_register_style($name,$src,$dependencies,$version){check($name==='inrcy-elementor-'.$GLOBALS['module']&&$src===false,'no stylesheet request');}
function wp_enqueue_style($name){check($name==='inrcy-elementor-'.$GLOBALS['module'],'independent style handle');}
function wp_add_inline_style($name,$css){$GLOBALS['css'].=$css;}
function render(){$GLOBALS['css']='';$GLOBALS['hooks']['wp_enqueue_scripts']();return $GLOBALS['css'];}
class Request{
    function __construct(private $input){}
    function get_body(){return wp_json_encode($this->input);}
    function get_json_params(){return $this->input;}
    function get_url_params(){return ['id'=>12];}
}
class DB{
    public $posts='wp_posts',$postmeta='wp_postmeta',$last_error='',$rows=[],$engine='InnoDB',$failure='',$onLock=null,$writes=0;
    public $post=['ID'=>'12','post_type'=>'page','post_status'=>'publish','post_password'=>'','post_modified_gmt'=>'2026-01-01 00:00:00','post_author'=>'15'];
    private $backup=null;
    function prepare($sql,...$args){return [$sql,$args];}
    function get_row($q,$type){
        check($q[1]===[12]&&str_contains($q[0],'FROM wp_posts WHERE ID=%d'),'post scope');
        if($this->backup!==null){
            check(str_contains($q[0],'FOR UPDATE'),'post lock');
            if($this->onLock){$cb=$this->onLock;$this->onLock=null;$cb($this);$this->backup=$this->rows;}
        }
        return $this->post;
    }
    function get_results($q,$type){
        if(str_starts_with($q[0],'SHOW TABLE STATUS'))return [['Name'=>$this->posts,'Engine'=>$this->engine],['Name'=>$this->postmeta,'Engine'=>$this->engine]];
        check($q[1]===[12,$GLOBALS['metaKey']]&&str_contains($q[0],"'_elementor_edit_mode','_elementor_data',%s"),'isolated metadata');
        if($this->backup!==null)check(str_contains($q[0],'FOR UPDATE'),'metadata lock');
        return $this->rows;
    }
    function insert($table,$row,$formats){
        check($this->backup!==null&&$row['meta_key']===$GLOBALS['metaKey']&&$row['post_id']===12,'isolated insert');
        $this->writes++;
        if($this->failure==='write')return false;
        $this->rows[]=['meta_id'=>'25','meta_key'=>$row['meta_key'],'meta_value'=>$this->failure==='corrupt'?'bad':$row['meta_value']];return 1;
    }
    function query($q){
        if($q==='START TRANSACTION'){$this->backup=$this->rows;return 0;}
        if($q==='ROLLBACK'){$this->rows=$this->backup;$this->backup=null;return 0;}
        if($q==='COMMIT'){if($this->failure==='commit')return false;$this->backup=null;return 0;}
        [$sql,$args]=$q;
        check($this->backup!==null&&str_starts_with($sql,'UPDATE wp_postmeta SET meta_value=')&&str_contains($sql,'BINARY meta_value=BINARY %s'),'no post or theme changes');
        [$next,$mid,$id,$key,$old]=$args;
        check($mid===25&&$id===12&&$key===$GLOBALS['metaKey'],'isolated update');
        $this->writes++;
        if($this->failure==='cas'||$old!==$this->rows[2]['meta_value'])return 0;
        $this->rows[2]['meta_value']=$next;return 1;
    }
}
$wpdb=new DB();
require dirname(__DIR__,2).'/ops/wordpress-elementor/inrcy-elementor/spacing.php';
if (defined('INRCY_APPEARANCE_TEST')) require dirname(__DIR__,2).'/ops/wordpress-elementor/inrcy-elementor/appearance.php';
$hooks['rest_api_init']();
function route($input=null,$collection='pages'){
    $handler=$GLOBALS['routes'][$collection][$input===null?0:1];
    check($handler['methods']===($input===null?'GET':'POST'),'method');
    return $handler['callback'](new Request($input));
}
function save_gap($value,$id='heading1',$prior=null){return route(['revision'=>($prior??route())['revision'],'widget'=>$id,'gap'=>$value,'confirm'=>true]);}
function undo_gap($prior){return route(['revision'=>$prior['revision'],'undo'=>true,'confirm'=>true]);}
function widget($id,$type,$settings){return ['elType'=>'widget','id'=>$id,'widgetType'=>$type,'settings'=>$settings,'elements'=>[]];}
$nodes=[
    widget('heading1','heading',['title'=>'Maçonnerie','_margin'=>['bottom'=>'60'],'header_size'=>'h2']),
    widget('icon1','icon-box',['title_text'=>'Notre métier','_margin'=>['top'=>'-90']]),
    widget('123','text-editor',['editor'=>'<p>Autre texte.</p>']),
    widget('dynamic','heading',['title'=>'Dynamique','__dynamic__'=>['title'=>'tag']]),
    widget('other','text-editor',['editor'=>'[template]']),
    ['elType'=>'container','id'=>'container','isLocked'=>true,'elements'=>[widget('child','heading',['title'=>'Locked'])]],
    widget('image1','image-box',['description_text'=>'Description seule']),
    widget('mixed','icon-box',['title_text'=>'Statique','description_text'=>'Variable','__dynamic__'=>['description_text'=>'tag']]),
    widget('global1','image-box',['title_text'=>'Variable','description_text'=>'Statique','__globals__'=>['title_text'=>'shared']]),
    widget('shortcode','image-box',['title_text'=>'Statique','description_text'=>'[variable]']),
    widget('empty1','icon-box',['title_text'=>'','description_text'=>'<br>']),
    widget('button1','button',['text'=>'Nous contacter','link'=>['url'=>'javascript:alert(1)']]),
];
$wpdb->rows=[['meta_id'=>'10','meta_key'=>'_elementor_edit_mode','meta_value'=>'builder'],
    ['meta_id'=>'11','meta_key'=>'_elementor_data','meta_value'=>wp_json_encode($nodes)]];
$original=$wpdb->rows;$post=$wpdb->post;$initial=route();$output=['ok'=>true,'scenario'=>$scenario];
check($initial['version']===1&&preg_match('/^[a-f0-9]{64}$/D',$initial['revision'])&&!$initial['canUndo']&&wp_json_encode($initial['values'])==='{}','empty state');
if ($scenario==='extended') {
    $item=['_id'=>'first','text'=>'Accès','link'=>['url'=>'/contact/?lang=fr']];
    $tab=['tabs'=>[['_id'=>'tabA','tab_title'=>'Livraison','tab_content'=>'<p>48 heures.</p>']]];
    $review=['slides'=>[['_id'=>'reviewA','content'=>'Très bien','name'=>'Jane','title'=>'Cliente']]];
    $widgets=[
        'button'=>['text'=>'Devis','link'=>['url'=>'https://example.test/devis','is_external'=>'on']],
        'icon-list'=>['icon_list'=>[$item,['_id'=>'second','text'=>'Appeler','link'=>['url'=>'tel:+33123']]]],
        'testimonial'=>['testimonial_name'=>'Jane','testimonial_content'=>'Très bien'],
        'call-to-action'=>['title'=>'Atelier','button'=>'Visiter','link'=>['url'=>'#plan']],
        'alert'=>['alert_title'=>'Info'], 'counter'=>['title'=>'Clients','ending_number'=>12],
        'flip-box'=>['title_text_a'=>'Face A','description_text_b'=>'Face B'],
        'tabs'=>$tab,'accordion'=>$tab,'toggle'=>$tab,'testimonial-carousel'=>$review,'reviews'=>$review,
        'price-list'=>['price_list'=>[['_id'=>'priceA','title'=>'Menu','price'=>'55€']]],
        'slides'=>['slides'=>[['_id'=>'slideA','heading'=>'Actualité','button_text'=>'Lire']]],
        'progress'=>['inner_text'=>'Avancement'], 'divider'=>['look'=>'line_text','text'=>'Ou'], 'star-rating'=>['title'=>'Note'],
    ];
    $disabled=[
        widget('bound','button',['text'=>'Texte','__dynamic__'=>['link'=>'tag']]),
        widget('mixedList','icon-list',['icon_list'=>[$item,['_id'=>'two','text'=>'Deux','__globals__'=>['text'=>'global']]]]),
        widget('badLink','icon-list',['icon_list'=>[['link'=>['url'=>'data:text/html,test']]+$item]]),
        widget('badRow','icon-list',['icon_list'=>[['text'=>'Texte']]]),
        widget('duplicate','icon-list',['icon_list'=>[$item,$item]]),
        widget('overflow','icon-list',['icon_list'=>array_map(fn($i)=>['_id'=>'row'.$i]+$item,range(1,101))]),
        widget('hidden','divider',['text'=>'Invisible','look'=>'line']),
        widget('embedded','testimonial',['testimonial_content'=>'<script>alert(1)</script>']),
        widget('boundTitle','call-to-action',['title'=>'Static','__globals__'=>['description'=>'external']]),
        widget('unsupported','price-table',['heading'=>'Offre']),
    ];
    foreach($widgets as $kind=>$settings)$nodes[]=widget($kind,$kind,$settings);
    $nodes=array_merge($nodes,$disabled);
    $source=$wpdb->rows[1]['meta_value']=wp_json_encode($nodes);
    $value=$module==='spacing'?24:['color'=>'#112233','background'=>'#abcdea','fontSize'=>24,'align'=>'center','lineHeight'=>140,'font'=>'serif'];
    $write=static fn($widget,$v)=>route(['revision'=>route()['revision'],'widget'=>$widget,
        ($GLOBALS['module']==='spacing'?'gap':'style')=>$v,'confirm'=>true]);
    foreach($disabled as $node)rejected($write($node['id'],$value),'invalid_widget',422);
    foreach(['__proto__','constructor','toString'] as $id)rejected($write($id,$value),'invalid_request');
    check(!$wpdb->writes && !$purges,'invalid widgets never cause writes');
    foreach(array_keys($widgets) as $kind)check($write($kind,$value)['values']->{$kind}===$value,'static '.$kind);
    $output['values']=(array)route()['values'];
    $output['css']=render();
    check($source===$wpdb->rows[1]['meta_value'],'links, icons, settings and text unchanged');
    check(!str_contains($output['css'],'https:')&&!str_contains($output['css'],'javascript:'),'no links enter CSS');
    $reset=$write('button',$module==='spacing'?0:null);
    check(!str_contains(render(),'[data-id="button"]'),'reset one widget');
    undo_gap($reset);
    check(render()===$output['css'],'undo restores the exact rules');
    $wpdb->rows[1]['meta_value']=str_replace('https://example.test/devis','javascript:alert(1)',str_replace('https:\\/\\/example.test\\/devis','javascript:alert(1)',$source));
    check(!str_contains(render(),'[data-id="button"]') && str_contains(render(),'[data-id="icon-list"]'),'revalidate link at render');
    echo json_encode($output);
    exit;
}
if (defined('INRCY_APPEARANCE_TEST')) return;
if($scenario==='permissions'){
    foreach(['logged','edit_post','publish_pages']as$cap){
        $caps[$cap]=false;
        rejected(route(),'forbidden',403);rejected(save_gap(24,'heading1',$initial),'forbidden',403);
        rejected($routes['pages'][1]['permission_callback'](new Request([])),'forbidden',403);$caps[$cap]=true;
    }
    rejected(route(null,'posts'),'not_found',404);
    $caps['locked']=true;rejected(save_gap(24),'locked',409);$caps['locked']=false;
    $caps['loaded']=false;rejected(route(),'not_supported',422);$caps['loaded']=true;
    foreach(['draft','future','private','trash']as$status){$wpdb->post['post_status']=$status;rejected(route(),'not_supported',422);}
    $wpdb->post['post_status']='publish';$wpdb->post['post_password']='0';rejected(route(),'not_supported',422);
    $wpdb->post=$post;$wpdb->post['post_type']='post';$caps['publish_posts']=false;rejected(route(null,'posts'),'forbidden',403);
    check($wpdb->writes===0,'no writes on refusal');
}elseif($scenario==='validation'){
    $ok=['revision'=>$initial['revision'],'confirm'=>true,'widget'=>'heading1','gap'=>16];
    foreach([['confirm'=>1],['confirm'=>false],['confirm'=>null],['revision'=>'bad'],['widget'=>'a"]{}'],['widget'=>123],
        ['undo'=>true],['css'=>'color:red'],['gap'=>'24'],['gap'=>true],['gap'=>-90],['gap'=>12],['gap'=>65],['gap'=>null]]as$wrong){
        rejected(route($wrong+$ok),'invalid_request');
    }
    rejected(route(['revision'=>$initial['revision'],'undo'=>true,'confirm'=>false]),'invalid_request');
    rejected(route(['revision'=>$initial['revision'],'widget'=>'heading1','gap'=>24]),'invalid_request');
    check($wpdb->writes===0,'strict schema');
}elseif($scenario==='scope'){
    foreach(['missing','mixed','global1','shortcode','empty1','button1','dynamic','other','child','container']as$widget)rejected(save_gap(24,$widget),'invalid_widget',422);
    $nodes[]=$nodes[0];$wpdb->rows[1]['meta_value']=wp_json_encode($nodes);rejected(route(),'not_supported',422);
    $wpdb->rows=$original;$wpdb->rows[0]['meta_value']='';rejected(route(),'not_supported',422);
    check($wpdb->writes===0,'no unsupported targets');
    $wpdb->rows=$original;
    save_gap(24,'icon1');$boxes=save_gap(32,'image1');
    check((array)$boxes['values']===['icon1'=>24,'image1'=>32],'single-field icon and image boxes');
    check(str_contains(render(),'[data-id="icon1"]')&&str_contains(render(),'[data-id="image1"]'),'published box spacing');
}elseif($scenario==='overlap'){
    $r=save_gap(24);$output['css']=render();
    check((array)$r['values']===['heading1'=>24]&&$r['canUndo'],'only selected widget');
    check($wpdb->post===$post&&array_slice($wpdb->rows,0,2)===$original,'original negative sibling margin and heading settings remain intact');
    $cleared=save_gap(0);check(render()===''&&wp_json_encode($cleared['values'])==='{}','no CSS at zero');
    undo_gap($cleared);check(render()===$output['css'],'restore CSS');
}elseif($scenario==='undo'){
    foreach([8,16,24,32,48,64]as$gap){
        $r=save_gap($gap);check($r['canUndo']&&$r['values']->heading1===$gap,'approved gaps');
    }
    $added=save_gap(8,'123');check(wp_json_encode($added['values'])==='{"heading1":64,"123":8}','numeric IDs stay object keys');
    $reloaded=route();check($reloaded['revision']===$added['revision']&&$reloaded['canUndo'],'reload retains undo');
    $undone=undo_gap($reloaded);
    check(!$undone['canUndo']&&(array)$undone['values']===['heading1'=>64]&&$undone['revision']!==$r['revision'],'exact, non-replayable undo');
    rejected(undo_gap($undone),'conflict',409);rejected(save_gap(64),'conflict',409);
    check($wpdb->post===$post&&array_slice($wpdb->rows,0,2)===$original,'only one private row written');
}elseif($scenario==='concurrent'){
    $wpdb->onLock=static function($db){$db->rows[1]['meta_value']=str_replace('heading1','new_widget',$db->rows[1]['meta_value']);};
    rejected(save_gap(16,'heading1',$initial),'conflict',409);check($wpdb->writes===0,'no stale override');
    $wpdb->rows=$original;$r=save_gap(24);rejected(save_gap(16,'heading1',$initial),'conflict',409);
    $wpdb->rows[1]['meta_value']=str_replace('heading1','reassigned',$wpdb->rows[1]['meta_value']);
    check(render()===''&&!route()['canUndo'],'owner change prevents stale style and undo');
    rejected(undo_gap($r),'conflict',409);
}elseif($scenario==='storage'){
    $wpdb->engine='MyISAM';rejected(save_gap(24),'storage_failed',503);$wpdb->engine='InnoDB';
    foreach(['write'=>'write_failed','corrupt'=>'verification_failed','commit'=>'verification_failed']as$failure=>$expected){
        $wpdb->failure=$failure;rejected(save_gap(24),$expected,500);
        check($wpdb->rows===$original&&!$purges,'rollback');
    }
    $wpdb->failure='';$r=save_gap(24);$wpdb->failure='cas';rejected(save_gap(8),'write_failed',500);
    check(route()['revision']===$r['revision'],'preserve winner');
}elseif($scenario==='public'){
    save_gap(24);check(render()!=='','public output');
    foreach(['admin','archive','ajax','404','feed','embed','customize','preview']as$mode)check(render()==='','skip '.$mode);
    $mode='';$_GET['elementor-preview']='12';check(render()==='','no editor output');unset($_GET['elementor-preview']);
    $queried=13;check(render()==='','other owner');$queried=12;
    $wpdb->post['post_status']='private';check(render()==='','private page');$wpdb->post=$post;
    $nodes[0]['settings']['__dynamic__']=['title'=>'new'];$wpdb->rows[1]['meta_value']=wp_json_encode($nodes);
    check(render()===''&&wp_json_encode(route()['values'])==='{}','changed widget becomes dynamic');
    $wpdb->rows[1]=$original[1];$wpdb->rows[2]['meta_value']=str_replace('"gap":24','"gap":"24px!important;"',$wpdb->rows[2]['meta_value']);
    check(render()==='','malformed metadata suppressed');
}else throw new Exception('Unknown scenario');
echo json_encode($output);
