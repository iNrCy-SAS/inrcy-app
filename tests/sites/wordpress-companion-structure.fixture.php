<?php
/** Offline boundary tests. Real block parsing is exercised in the WP-CLI fixture. */
define('ABSPATH',__DIR__.'/');define('ARRAY_A','ARRAY_A');
$scenario=$argv[1]??'';
function check($ok,$why){if(!$ok)throw new Exception($why);}
class WP_Error{function __construct(public $code,public $message,public $data){}}
function is_wp_error($v){return $v instanceof WP_Error;}
function __($s,$domain){return $s;}
function rejected($v,$code,$status=400){check(is_wp_error($v)&&$v->code==='inrcy_structure_'.$code&&$v->data['status']===$status,'expected '.$code.' got '.json_encode($v));}
function add_action($name,$callback){if($name==='rest_api_init'&&$callback[0]==='INRCY_Structure')$callback();}
function register_rest_route($namespace,$route,$handlers){check($namespace==='inrcy-site/v1','namespace');$GLOBALS['routes'][explode('/',$route)[1]]=$handlers;}
function register_rest_field($types,$name,$settings){check($types===['page','post']&&$name==='inrcy_site','version field');$GLOBALS['version_field']=$settings;}
$caps=['logged'=>true,'edit_post'=>true,'publish_pages'=>true,'publish_posts'=>true,'read_post'=>true,'lock'=>false];
$purges=[];$medium='Équipe & atelier "bleu"';$canonical='https://owned.example/contact/';$destination='publish';
function current_user_can($cap,...$args){return $GLOBALS['caps'][$cap]??false;}
function is_user_logged_in(){return $GLOBALS['caps']['logged'];}
function get_post($id){
    if($id===12)return (object)$GLOBALS['wpdb']->post;
    if($id===77)return (object)['post_type'=>'attachment','post_title'=>'Atelier','post_password'=>'','post_status'=>'inherit'];
    if($id===81)return (object)['post_type'=>'page','post_password'=>'','post_status'=>$GLOBALS['destination']];
    return null;
}
function get_post_type_object($type){return (object)['cap'=>(object)['publish_posts'=>$type==='page'?'publish_pages':'publish_posts']];}
function get_current_blog_id(){return 1;}
function wp_check_post_lock($id){return $GLOBALS['caps']['lock'];}
function wp_json_encode($v){return json_encode($v);}
function wp_generate_uuid4(){return bin2hex(random_bytes(16));}
function wp_salt($scheme){return 'fixture-only';}
function wp_strip_all_tags($text,$break=false){return strip_tags($text);}
function current_time($type,$utc=false){return '2026-01-02 00:00:00';}
function clean_post_cache($id){$GLOBALS['purges'][]=$id;}
function wp_cache_delete($id,$group){}
function delete_post_meta($id,$key){check(in_array($key,['_elementor_element_cache','_elementor_page_assets','_elementor_css'],true),'no unrelated cleanup');}
function do_action(...$args){}
function did_action($name){return $name==='elementor/loaded';}
function has_blocks($html){return str_contains($html,'<!-- wp:');}
function serialize_block_attributes($attrs){return json_encode($attrs);}
function get_comment_delimited_block_content($name,$attrs,$content){
    $name=substr($name,5);
    return '<!-- wp:'.$name.($attrs?' '.serialize_block_attributes($attrs):'').' -->'.$content.'<!-- /wp:'.$name.' -->';
}
function serialize_block($block){
    $content='';$index=0;
    foreach($block['innerContent']as$literal)$content.=$literal??serialize_block($block['innerBlocks'][$index++]);
    return get_comment_delimited_block_content($block['blockName'],$block['attrs'],$content);
}
function native_block($name,$open,$children=[],$close='',$attrs=[]){
    $parts=[$open];
    foreach($children as$index=>$child){if($index)$parts[]="\n\n";$parts[]=null;}
    if($children)$parts[]=$close;
    return ['blockName'=>'core/'.$name,'attrs'=>$attrs,'innerHTML'=>implode('',$parts),'innerContent'=>$parts,'innerBlocks'=>$children];
}
function home_url($path){return 'https://owned.example'.$path;}
function get_permalink($id){return $GLOBALS['canonical'];}
function url_to_postid($url){return 81;}
function get_post_status($attachment){return 'publish';}
function wp_attachment_is_image($id){return $id===77;}
function wp_get_attachment_url($id){return 'https://owned.example/a.png';}
function wp_get_attachment_image_url($id,$size){return $size==='medium'?'https://owned.example/a-300.png':false;}
function attachment_url_to_postid($src){return $src==='https://owned.example/a.png'?77:0;}
function wp_get_attachment_metadata($id){return ['sizes'=>['medium'=>['file'=>'a-300.png']]];}
function get_post_meta($id,$key,$single){check($id===77&&$key==='_wp_attachment_image_alt'&&!$single,'only library alt');return [$GLOBALS['medium']];}
function esc_attr($value){return htmlspecialchars($value,ENT_QUOTES,'UTF-8');}
class WP_HTML_Tag_Processor{
    function __construct(private $html){}
    function next_tag($name){return $name==='img';}
    function has_class($key){return str_contains($this->html,'class="'.$key.'"');}
    function get_attribute($key){return preg_match('/\s'.$key.'="([^"]*)"/',$this->html,$m)?$m[1]:null;}
}
class Req{
    function __construct(private $input){}
    function get_param($key){return $this->input[$key]??null;}
    function get_body(){return wp_json_encode($this->input);}
    function get_json_params(){return $this->input;}
    function get_url_params(){return ['id'=>12];}
}
class DB{
    public $posts='wp_posts',$postmeta='wp_postmeta',$last_error='',$rows=[],$engine='InnoDB',$failure='',$onLock=null,$writes=0;
    public $post=['ID'=>'12','post_type'=>'page','post_status'=>'publish','post_password'=>'','post_title'=>'Titre initial','post_modified'=>'2026-01-01 00:00:00','post_modified_gmt'=>'2026-01-01 00:00:00','post_content'=>'<h1>Mentions légales</h1><h3>Éditeur</h3><h4>Adresse</h4><h3>Contact</h3>'];
    private $backup=null;
    function prepare($sql,...$args){return [$sql,$args];}
    function get_row($q,$type){
        check($q[1]===[12]&&str_contains($q[0],'FROM wp_posts WHERE ID=%d'),'scoped post');
        if($this->backup!==null){
            check(str_contains($q[0],'FOR UPDATE'),'post lock');
            if($this->onLock){$cb=$this->onLock;$this->onLock=null;$cb($this);$this->backup=[$this->post,$this->rows];}
        }
        return $this->post;
    }
    function get_results($q,$type){
        if(str_starts_with($q[0],'SHOW TABLE STATUS'))return [['Name'=>$this->posts,'Engine'=>$this->engine],['Name'=>$this->postmeta,'Engine'=>$this->engine]];
        check($q[1]===[12]&&!str_contains($q[0],'rank_math')&&!str_contains($q[0],'native_seo'),'structure metadata only');
        if($this->backup!==null)check(str_contains($q[0],'FOR UPDATE'),'metadata lock');
        return $this->rows;
    }
    function insert($table,$row,$formats){
        check($this->backup!==null&&$row['meta_key']===INRCY_Structure::HISTORY&&$row['post_id']===12,'only structure history');
        if($this->failure==='history')return false;
        $this->rows[]=['meta_id'=>'25','meta_key'=>$row['meta_key'],'meta_value'=>$row['meta_value']];return 1;
    }
    function query($q){
        if($q==='START TRANSACTION'){$this->backup=[$this->post,$this->rows];return 0;}
        if($q==='ROLLBACK'){[$this->post,$this->rows]=$this->backup;$this->backup=null;return 0;}
        if($q==='COMMIT'){if($this->failure==='commit')return false;$this->backup=null;return 0;}
        [$sql,$args]=$q;
        check($this->backup!==null&&str_contains($sql,'BINARY %s'),'must compare exact source');
        $this->writes++;
        if($this->failure==='cas')return 0;
        if(str_starts_with($sql,'UPDATE wp_posts SET post_content=')){
            [$next,$date,$gmt,$id,$old]=$args;
            check($id===12&&$this->post['post_content']===$old&&!str_contains($sql,'post_status'),'unchanged status');
            $this->post['post_content']=$this->failure==='corrupt'?'bad':$next;$this->post['post_modified']=$date;$this->post['post_modified_gmt']=$gmt;return 1;
        }
        check(str_starts_with($sql,'UPDATE wp_postmeta SET meta_value='),'no theme changes');
        [$next,$mid,$id]=$args;
        $old=array_pop($args);$key=$args[3]??'_elementor_data';
        foreach($this->rows as$i=>$row)if($mid===(int)$row['meta_id']&&$id===12&&$key===$row['meta_key']&&$old===$row['meta_value']){
            $this->rows[$i]['meta_value']=$next;return 1;
        }
        return 0;
    }
}
$wpdb=new DB();
require dirname(__DIR__,2).'/ops/wordpress-elementor/inrcy-elementor/inrcy-elementor.php';
function call_route($input=null,$route='pages'){
    $handler=$GLOBALS['routes'][$route][$input===null?0:1];
    check($handler['methods']===($input===null?'GET':'POST'),'method');
    return $handler['callback'](new Req($input));
}
function change($state,$keys=null){return call_route(['revision'=>$state['revision'],'keys'=>$keys??array_column($state['changes'],'key')]);}
function reverse_change($s){return call_route(['revision'=>$s['revision'],'undo'=>$s['undo']]);}
function plan($method,...$args){
    $instance=new INRCY_Structure();
    $m=new ReflectionMethod($instance,$method);
    if(PHP_VERSION_ID<80100)$m->setAccessible(true);
    $m->invoke($instance,...$args);
    $data=(array)$instance;
    return array_values($data["\0INRCY_Structure\0changes"]);
}
$state=call_route();$before=$wpdb->post;
if($scenario==='permissions'){
    check($version_field['schema']['context']===['edit']&&$version_field['schema']['readonly']&&!isset($version_field['update_callback']),'read-only version marker');
    $version=static fn($context)=>$GLOBALS['version_field']['get_callback'](['id'=>12],'inrcy_site',new Req(['context'=>$context]));
    check($version('edit')==='1.3.0'&&$version('view')===null&&$version('embed')===null,'edit-only version');
    foreach(['logged','edit_post','publish_pages']as$cap){
        $caps[$cap]=false;check($version('edit')===null,'private version');rejected(call_route(),'forbidden',403);rejected(change($state),'forbidden',403);$caps[$cap]=true;
    }
    $wpdb->post['post_type']='post';check($version('edit')==='1.3.0','version on posts');$wpdb->post['post_type']='page';
    $caps['lock']=true;rejected(change($state),'locked',409);
    rejected(call_route(null,'posts'),'not_found',404);
    check($wpdb->writes===0,'no failed writes');
}elseif($scenario==='selection'){
    foreach([[],['heading:0','heading:0'],['heading:0',true],['heading:0"'],array_fill(0,101,'alt:0')]as$keys)rejected(change($state,$keys),'invalid_request');
    rejected(change($state,['heading:0','link:9']),'invalid_selection',422);
    rejected(call_route(['revision'=>$state['revision'],'keys'=>['heading:0'],'post_status'=>'draft']),'invalid_request');
    check(!$wpdb->writes,'reject entire invalid set before mutation');
    $s=change($state,['heading:2']);
    check($s['applied']===['heading:2']&&$wpdb->post['post_content']===str_replace('<h3>Contact</h3>','<h2>Contact</h2>',$before['post_content']),'exact selection');
}elseif($scenario==='hierarchy'){
    check(array_column($state['changes'],'after')===['h2','h3','h2'],'same-depth siblings remain siblings');
    $s=change($state);
    check($wpdb->post['post_content']==='<h1>Mentions légales</h1><h2>Éditeur</h2><h3>Adresse</h3><h2>Contact</h2>','hierarchy');
    check(!call_route()['changes'],'no outstanding repairs');
    $undone=reverse_change($s);
    check($undone['applied']&&$undone['applied']===$s['applied']&&!isset($undone['undo']),'explicit inverse keys');
    check($wpdb->post['post_content']===$before['post_content']&&$wpdb->post['post_status']==='publish'&&$wpdb->post['post_title']===$before['post_title'],'full original and status');
}elseif($scenario==='elementor'){
    $raw='[ {"id":"p","elType":"container","settings":[],"elements":[{"id":"a","elType":"widget","widgetType":"heading","settings":{"title":"Éditeur","header_size" : "h3","align":"center"}},{"id":"b","elType":"widget","widgetType":"heading","settings":{"title":"Contact","header_size":"h3","__dynamic__":{"title":"dynamic"}}}]} ]';
    $wpdb->rows=[['meta_id'=>'10','meta_key'=>'_elementor_edit_mode','meta_value'=>'builder'],['meta_id'=>'11','meta_key'=>'_elementor_data','meta_value'=>$raw]];
    $s=call_route();check(count($s['changes'])===1&&$s['changes'][0]['label']==='Éditeur','skip dynamic');
    $r=change($s);check($wpdb->post===$before&&$wpdb->rows[1]['meta_value']===str_replace(': "h3"',': "h2"',$raw),'exact widget only');
    check(reverse_change($r)['applied']===['heading:0']&&$wpdb->rows[1]['meta_value']===$raw,'restore original JSON');
    $wpdb->rows[1]['meta_value']=str_replace('"id":"b"','"id":"a"',$raw);check(call_route()['changes']===[],'ambiguous widgets');
}elseif($scenario==='incompatible'){
    foreach(['draft','private','future','trash']as$status){$wpdb->post['post_status']=$status;check(call_route()['changes']===[],'no '.$status);}
    $wpdb->post=$before;$wpdb->post['post_password']='0';check(call_route()['changes']===[],'protected');
    $wpdb->post=$before;
    foreach(['<script><h3>Fake</h3></script>','<h3>[dynamic]</h3>','<h3 hidden>Invisible</h3>','<h1>Title</h1><h2>Sub</h2><h3>OK</h3>','<h3>Broken</h4>']as$html){
        $wpdb->post['post_content']=$html;check(call_route()['changes']===[],'unsafe classic');
    }
}elseif($scenario==='images'){
    $image='<figure><img src="https://owned.example/a.png" class="wp-image-77" /></figure>';
    $attrs=['id'=>77];
    $s=plan('image',$image,0,$attrs);check($s[0]['before']===''&&$s[0]['after']===$medium,'library text');
    foreach([' alt=""',' alt="Existing"',' role="presentation"',' aria-hidden="true"',' aria-label="Custom"',' hidden']as$extra)check(plan('image',str_replace('<img','<img'.$extra,$image),0,$attrs)===[],'explicit or decorative');
    check(!plan('image',str_replace('a.png','b.png',$image),0,$attrs),'wrong file');
    check(!plan('image',str_replace('wp-image-77','wp-image-79',$image),0,$attrs),'wrong media');
    $medium='<strong>unsafe</strong>';check(!plan('image',$image,0,$attrs),'no HTML alt');
}elseif($scenario==='classic-media'||$scenario==='editor-media'){
    $html='<div><p>🎯 Été, "édition" et café</p><h3 class="test">Éditeur <strong>du site</strong></h3>'
        .'<p><img src="https://owned.example/a.png" /></p><figure><img class="wp-image-77" src="https://owned.example/a-300.png" /></figure>'
        .'<p><img alt="" src="https://owned.example/a.png"></p><p aria-hidden="true"><img src="https://owned.example/a.png"></p>'
        .'<p><img src="https://elsewhere.example/a.png"></p></div>';
    $next=str_replace(['<h3 ','</h3>','<img src="https://owned.example/a.png" />','<img class="wp-image-77"'],
        ['<h2 ','</h2>','<img alt="'.esc_attr($medium).'" src="https://owned.example/a.png" />','<img alt="'.esc_attr($medium).'" class="wp-image-77"'],$html);
    $builder=$scenario==='editor-media';
    if($builder){
        $widget=['id'=>'w1','elType'=>'widget','widgetType'=>'text-editor','settings'=>['editor'=>$html,'align'=>'right']];
        $dynamic=$widget;$dynamic['id']='w2';$dynamic['settings']['__dynamic__']=['editor'=>'dynamic'];
        $raw=json_encode([$widget,$dynamic],JSON_PRETTY_PRINT);
        $wpdb->rows=[['meta_id'=>'10','meta_key'=>'_elementor_edit_mode','meta_value'=>'builder'],['meta_id'=>'11','meta_key'=>'_elementor_data','meta_value'=>$raw]];
    }else $wpdb->post['post_content']=$html;
    $s=call_route();
    check(array_column($s['changes'],'type')===['heading','alt','alt'],'rich opening and two supported images only');
    $r=change($s);check(count($r['applied'])===3,'mixed set');
    if($builder){
        $widget['settings']['editor']=$next;
        check($wpdb->rows[1]['meta_value']===json_encode([$widget,$dynamic],JSON_PRETTY_PRINT),'unrelated JSON and Unicode escapes preserved');
        check($wpdb->post===$before,'no post-content write for Elementor');
    }else check($wpdb->post['post_content']===$next,'classic content exact');
    check(reverse_change(call_route())['applied']===$r['applied'],'undo keys');
    check($builder?$wpdb->rows[1]['meta_value']===$raw:$wpdb->post['post_content']===$html,'exact rich restoration');
    $s=call_route();$medium='Autre description';rejected(change($s),'conflict',409);
    $caps['read_post']=false;check(array_column(call_route()['changes'],'type')===['heading'],'no private media leak');
}elseif($scenario==='links'){
    $p='<p>Voir <a href="http://owned.example/contact/">Contact</a></p>';
    $s=plan('links',$p,0);check($s[0]['type']==='link'&&$s[0]['after']===$canonical,'exact HTTPS permalink');
    foreach(['https://owned.example/contact/','http://external.example/contact/','http://owned.example/old/','http://owned.example/contact/#x','http://owned.example/contact/?x=1']as$url){
        check(!plan('links',str_replace('http://owned.example/contact/',$url,$p),0),'never infer redirects');
    }
    $url='http://owned.example/contact/';
    $btn='<div class="wp-block-button"><a class="wp-block-button__link wp-element-button" href="'.$url.'">Écrire à l’atelier</a></div>';
    $li='<li>Équipe : <a href="'.$url.'">Coordonnées</a>.</li>';
    $button=native_block('button',$btn);
    $item=native_block('list-item',$li);
    $buttons=native_block('buttons','<div class="wp-block-buttons">',[$button],'</div>');
    $list=native_block('list','<ul class="wp-block-list">',[native_block('list-item','<li>Été</li>'),$item],'</ul>');
    $quote=native_block('quote','<blockquote class="wp-block-quote">',[$list],'<cite>Atelier</cite></blockquote>');
    $details=native_block('details','<details class="wp-block-details"><summary>Coordonnées</summary>',[$quote],'</details>');
    $cover=native_block('cover','<div class="wp-block-cover"><span aria-hidden="true" class="wp-block-cover__background has-background-dim"></span>'
        .'<img class="wp-block-cover__image-background wp-image-77" alt="" src="https://owned.example/a.png" data-object-fit="cover"/>'
        .'<div class="wp-block-cover__inner-container">',[$buttons,$details],'</div></div>');
    $changes=plan('block',$cover,0,0);
    check(array_column($changes,'label')===['Écrire à l’atelier','Coordonnées']&&array_column($changes,'after')===[$canonical,$canonical],'native box and list links');
    $raw=serialize_block($cover);
    $apply=Closure::bind(static function($tree,$raw){
        $plan=new INRCY_Structure();$plan->block($tree,0,0);
        [$next,$inverse]=INRCY_Structure::transform($raw,array_merge(...array_values($plan->patches)));
        return [$next,INRCY_Structure::transform($next,$inverse)[0]];
    },null,INRCY_Structure::class);
    [$next,$restored]=$apply($cover,$raw);
    check($next===str_replace($url,$canonical,$raw)&&$raw===$restored,'only insert two HTTPS characters, then exact byte restoration');
    $mix=$cover;
    $mix['innerBlocks'][0]=native_block('heading','<h3 class="wp-block-heading">Écrire à l’atelier</h3>',[],'',['level'=>3]);
    $mix['innerBlocks'][1]['innerBlocks'][0]['innerBlocks'][0]=native_block('image','<figure><img src="https://owned.example/a.png" class="wp-image-77" /></figure>',[],'',['id'=>77]);
    check(array_column(plan('block',$mix,0,0),'type')===['heading','alt'],'nested editorial blocks, never the decorative cover image');
    $raw=serialize_block($mix);[$next,$restored]=$apply($mix,$raw);
    check($restored===$raw&&str_contains($next,'<h2 class="wp-block-heading">')&&str_contains($next,'<img alt="'.esc_attr($medium).'"')
        &&str_contains($next,'alt="" src="https://owned.example/a.png"'),'native tags and ALT preserve the cover, citation and all unrelated bytes');
    check(!plan('block',$button,0,0)&&!plan('block',$item,0,0),'orphan button and list item');
    $alt_button=str_replace('class="wp-block-button__link wp-element-button" href="'.$url.'"','href="'.$url.'" class="wp-block-button__link"',$btn);
    check(count(plan('links',$alt_button,0,'core/button'))===1,'older native button');
    foreach([$btn,$li]as$html){
        $name=$html===$btn?'core/button':'core/list-item';
        foreach([str_replace($url,$url.'?x=1',$html),str_replace($url,$url.'#x',$html),str_replace($url,'http://external.example/contact/',$html),
            str_replace('href=','data-wp-bind--href="x" href=',$html),str_replace('href=','href="http://duplicate.example/" href=',$html),
            str_replace('</a>','[shortcode]</a>',$html),str_replace('</a>','&#91;shortcode&#93;</a>',$html),
            str_replace('</a>','</a><a href="'.$url.'">Other</a>',$html)]as$invalid){
            check(!plan('links',$invalid,0,$name),'no guess for dynamic, ambiguous or non-canonical URL');
        }
    }
    foreach([['lock'=>['move'=>true]],['metadata'=>['bindings'=>['url'=>'dynamic']]],['url'=>$url]]as$attrs){
        $restricted=$buttons;$restricted['innerBlocks'][0]['attrs']=$attrs;
        check(!plan('block',$restricted,0,0),'locked, duplicated or bound URL is opaque');
    }
    $locked=$cover;$locked['attrs']['templateLock']='all';check(!plan('block',$locked,0,0),'locked parent');
    $dynamic=$cover;$dynamic['attrs']['useFeaturedImage']=true;check(!plan('block',$dynamic,0,0),'dynamic cover');
    $hidden=$list;$hidden['innerContent'][0]='<ul hidden>';check(!plan('block',$hidden,0,0),'hidden list');
    $hidden=$cover;$hidden['attrs']['metadata']['visibility']=false;check(!plan('block',$hidden,0,0),'hidden parent');
    $bad=$details;$bad['innerContent'][0]='<details class="wp-block-details"><summary>[dynamic]</summary>';
    check(!plan('block',$bad,0,0),'shortcode summary');
    $wrong=$buttons;$wrong['innerBlocks'][0]=$item;check(!plan('block',$wrong,0,0),'mismatched container');
    $destination='private';check(!plan('links',$p,0)&&!plan('block',$cover,0,0),'private target');
}elseif($scenario==='recovery'){
    $r=change($state);$fresh=call_route();
    check($r['revision']===$fresh['revision']&&$fresh['undo']===$r['undo']&&preg_match('/^[a-f0-9]{64}$/D',$r['undo']),'recover lost response');
    rejected(call_route(['revision'=>$r['revision'],'undo'=>str_repeat('0',64)]),'conflict',409);
    $u=reverse_change($fresh);check($u['applied']===$r['applied']&&$u['revision']!==$state['revision']&&call_route()['undo']===null,'restore once');
    rejected(change($state),'conflict',409);rejected(reverse_change($r),'conflict',409);
}elseif($scenario==='storage'){
    $wpdb->engine='MyISAM';rejected(change($state),'storage_failed',503);$wpdb->engine='InnoDB';
    foreach(['cas'=>['conflict',409],'corrupt'=>['verification_failed',500],'history'=>['write_failed',500],'commit'=>['verification_failed',500]]as$failure=>$expected){
        $wpdb->failure=$failure;rejected(change($state),...$expected);
        check($wpdb->post===$before&&!$wpdb->rows&&!$purges,'transaction rolled back');
    }
}elseif($scenario==='conflicts'){
    $wpdb->onLock=static function($db){$db->post['post_content'].='<p>Concurrent</p>';};
    rejected(change($state),'conflict',409);check(str_ends_with($wpdb->post['post_content'],'Concurrent</p>'),'keep concurrent post');
    $r=change(call_route());
    $wpdb->rows[0]['meta_value']=str_replace('heading:0','heading:9',$wpdb->rows[0]['meta_value']);
    check(call_route()['undo']===null,'tampered inverse');
    rejected(reverse_change($r),'conflict',409);
}else throw new Exception('Unknown scenario');
echo json_encode(['ok'=>true,'scenario'=>$scenario]);
