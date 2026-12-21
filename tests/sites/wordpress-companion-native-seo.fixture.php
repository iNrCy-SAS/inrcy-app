<?php
/** Local WP boundary doubles. The separate REST fixture runs the real core. */
define('ABSPATH',__DIR__.'/'); define('ARRAY_A','ARRAY_A');
error_reporting(E_ALL);
$scenario=$argv[1]??'';
class WP_Error {
    public function __construct(public $code,public $message,public $data){}
}
function is_wp_error($v){return $v instanceof WP_Error;}
function __($s,$domain){return $s;}
function check($ok,$message){if(!$ok)throw new Exception($message);}
function error_is($v,$code,$status){
    check(is_wp_error($v)&&$v->code==='inrcy_native_seo_'.$code&&$v->data['status']===$status,'expected '.$code.' but got '.json_encode($v));
}
$caps=['logged'=>true,'edit_post'=>true,'publish_pages'=>true,'publish_posts'=>true,'locked'=>false];
$theme=true;$plugins=[];$network=[];$mode='';$queried=12;$hooks=[];$purges=[];
function is_user_logged_in(){return $GLOBALS['caps']['logged'];}
function current_user_can($cap,...$args){return $GLOBALS['caps'][$cap]??false;}
function wp_check_post_lock($id){return $GLOBALS['caps']['locked']?7:false;}
function get_post($id){return $id===12?(object)$GLOBALS['wpdb']->post:null;}
function get_post_type_object($type){return (object)['cap'=>(object)['publish_posts'=>$type==='page'?'publish_pages':'publish_posts']];}
function current_theme_supports($name){return $name==='title-tag'&&$GLOBALS['theme'];}
function is_multisite(){return (bool)$GLOBALS['network'];}
function get_site_option($key,$default){return $GLOBALS['network'];}
function get_option($key,$default){return $key==='active_plugins'?$GLOBALS['plugins']:$default;}
function get_post_meta($id,$key,$single){
    check($id===12&&$key===INRCY_Native_SEO::META_KEY&&$single===false,'read protected row only');
    return array_column($GLOBALS['wpdb']->rows,'meta_value');
}
function wp_json_encode($v){return json_encode($v);}
function wp_generate_uuid4(){return bin2hex(random_bytes(16));}
function clean_post_cache($id){$GLOBALS['purges'][]=['post',$id];}
function wp_cache_delete($id,$group){$GLOBALS['purges'][]=[$group,$id];}
function add_action($name,$callback,$priority=10){$GLOBALS['hooks'][$name][$priority][is_array($callback)?implode('::',$callback):'test']=$callback;}
function add_filter(...$args){add_action(...$args);}
function do_action($name,...$args){
    if($name==='litespeed_purge_post'){$GLOBALS['purges'][]=[$name,$args[0]];return;}
    $callbacks=$GLOBALS['hooks'][$name]??[];ksort($callbacks,SORT_NUMERIC);
    foreach($callbacks as$list)foreach($list as$cb)$cb(...$args);
}
function register_rest_field($types,$name,$settings){
    check($types===['page','post']&&$name==='inrcy_native_seo','private field name');
    $GLOBALS['field']=$settings;
}
function register_rest_route($namespace,$route,$settings){
    check($namespace==='inrcy-elementor/v1'&&preg_match('~^'.$route.'$~D','/native-seo/12')&&$settings['methods']==='POST','route');
    $GLOBALS['route']=$settings;
}
function is_admin(){return $GLOBALS['mode']==='admin';}
function wp_doing_ajax(){return $GLOBALS['mode']==='ajax';}
function is_singular($types){return $GLOBALS['mode']!=='archive'&&in_array($GLOBALS['wpdb']->post['post_type'],$types,true);}
function is_feed(){return $GLOBALS['mode']==='feed';}
function is_preview(){return $GLOBALS['mode']==='preview';}
function is_customize_preview(){return $GLOBALS['mode']==='customize';}
function is_404(){return $GLOBALS['mode']==='404';}
function is_embed(){return $GLOBALS['mode']==='embed';}
function is_paged(){return $GLOBALS['mode']==='paged';}
function get_query_var($name){return $GLOBALS['mode']==='part'?2:1;}
function get_queried_object_id(){return $GLOBALS['queried'];}
function esc_attr($value){return htmlspecialchars($value,ENT_QUOTES,'UTF-8');}
function esc_html($value){return htmlspecialchars($value,ENT_QUOTES,'UTF-8');}
class WP_HTML_Tag_Processor {
    private $tags=[],$current='';
    function __construct(private $input){preg_match_all('/<meta\b[^>]*>/i',$input,$matches);$this->tags=$matches[0];}
    function next_tag($name){check($name==='meta','only examine meta tags');$this->current=array_shift($this->tags);return $this->current!==null;}
    function get_attribute($name){return preg_match('/\bname="([^"]*)"/i',$this->current,$m)?$m[1]:null;}
    function paused_at_incomplete_token(){return str_ends_with($this->input,'<meta');}
}
class Request {
    function __construct(private $input=[],private $context='edit'){}
    function get_param($key){return $key==='context'?$this->context:null;}
    function get_url_params(){return ['id'=>'12'];}
    function get_body(){return wp_json_encode($this->input);}
    function get_json_params(){return $this->input;}
}
class TestDB {
    public $posts='wp_posts',$postmeta='wp_postmeta',$last_error='',$engine='InnoDB',$rows=[],$writes=0,$rollback=0,$failure='',$onLock=null;
    public $post=['ID'=>'12','post_type'=>'page','post_author'=>'5','post_status'=>'publish','post_title'=>'Visible heading','post_password'=>'','post_name'=>'atelier','post_modified'=>'2026-01-01','post_modified_gmt'=>'2026-01-01'];
    private $backup=null;
    function prepare($sql,...$args){return [$sql,$args];}
    function get_row($q,$type){
        check($q[1]===[12]&&str_contains($q[0],'FROM wp_posts WHERE ID=%d'),'bound post');
        if($this->backup!==null){
            check(str_contains($q[0],'FOR UPDATE'),'post row lock');
            if($this->onLock){$cb=$this->onLock;$this->onLock=null;$cb($this);$this->backup=$this->rows;}
        }
        return $this->post;
    }
    function get_results($q,$type){
        if(str_starts_with($q[0],'SHOW TABLE STATUS'))return [['Name'=>$this->posts,'Engine'=>$this->engine],['Name'=>$this->postmeta,'Engine'=>$this->engine]];
        check($q[1]===[12,INRCY_Native_SEO::META_KEY],'bound metadata');
        if($this->backup!==null)check(str_contains($q[0],'FOR UPDATE'),'metadata row lock');
        return $this->rows;
    }
    function insert($table,$row,$formats){
        check($this->backup!==null&&$table===$this->postmeta&&$row['post_id']===12&&$row['meta_key']===INRCY_Native_SEO::META_KEY,'one protected row');
        $this->writes++;
        if($this->failure==='write')return false;
        $this->rows[]=['meta_id'=>'25','meta_key'=>$row['meta_key'],'meta_value'=>$this->failure==='verify'?'bad':$row['meta_value']];
        return 1;
    }
    function query($q){
        if($q==='START TRANSACTION'){$this->backup=$this->rows;return 0;}
        if($q==='ROLLBACK'){$this->rows=$this->backup;$this->backup=null;$this->rollback++;return 0;}
        if($q==='COMMIT'){if($this->failure==='commit')return false;$this->backup=null;return 0;}
        [$sql,$args]=$q;
        check($this->backup!==null&&str_starts_with($sql,'UPDATE wp_postmeta SET meta_value=')&&str_contains($sql,'BINARY meta_value=BINARY %s'),'exact transactional compare');
        [$raw,$mid,$id,$key,$old]=$args;
        check($mid===25&&$id===12&&$key===INRCY_Native_SEO::META_KEY,'scoped update');
        if($this->failure==='cas'||$old!==$this->rows[0]['meta_value'])return 0;
        $this->rows[0]['meta_value']=$raw;$this->writes++;return 1;
    }
}
$wpdb=new TestDB();
require dirname(__DIR__,2).'/ops/wordpress-elementor/inrcy-elementor/native-seo.php';
do_action('rest_api_init');
function state($context='edit'){return ($GLOBALS['field']['get_callback'])(['id'=>12],'inrcy_native_seo',new Request([],$context));}
function write($input,$revision=null){
    $r=new Request($input+['operation'=>'apply','revision'=>$revision??state()['revision']]);
    return ($GLOBALS['route']['callback'])($r);
}
function head($extra=null,$outer=''){
    do_action('wp');
    add_action('wp_head',$extra??static function(){},45);
    ob_start();echo $outer;do_action('wp_head');return ob_get_clean();
}
function title($default=''){
    $cb=$GLOBALS['hooks']['pre_get_document_title'][PHP_INT_MAX]['INRCY_Native_SEO::document_title']??null;
    return $cb?$cb($default):$default;
}
$initial=state();
$values=['title'=>'Métier & équipe','description'=>'Une description "utile" & claire.'];
if($scenario==='permissions'){
    check($field['schema']['context']===['edit']&&$field['schema']['readonly']&&!isset($field['update_callback']),'read-only contextual schema');
    check(state('view')===null&&state('embed')===null&&preg_match('/^[a-f0-9]{64}$/D',$initial['revision']),'edit only');
    foreach(['logged','edit_post','publish_pages']as$cap){
        $caps[$cap]=false;
        check(state()===null,'unauthorized read');
        error_is(($route['permission_callback'])(new Request()),'forbidden',403);
        error_is(write($values,$initial['revision']),'forbidden',403);
        $caps[$cap]=true;
    }
    $wpdb->post['post_type']='post';$caps['publish_posts']=false;
    check(state()===null,'post publish permission');
    error_is(write($values,$initial['revision']),'forbidden',403);
    $caps['publish_posts']=true;$caps['locked']=true;
    error_is(write($values),'locked',409);
    check($wpdb->writes===0,'no writes');
}elseif($scenario==='validation'){
    foreach(['<img>','&lt;script&gt;','[gallery]','{{name}}',"\nline",' padded',"\u{200B}hidden",str_repeat('é',201),null,5,['bad']]as$value)error_is(write(['title'=>$value]),'invalid_text',400);
    error_is(write(['description'=>str_repeat('é',501)]),'invalid_text',400);
    foreach([[],['title'=>'a','content'=>'x'],['id'=>1,'title'=>'a'],['operation'=>'undo','title'=>'abc'],['operation'=>'remove'],['revision'=>'bad','title'=>'Bad']]as$input)error_is(write($input),'invalid_request',400);
    error_is(write(['title'=>str_repeat('x',8200)]),'request_limit',413);
    check($wpdb->writes===0&&state()===$initial,'invalid requests untouched');
}elseif($scenario==='apply-undo'){
    $before=$wpdb->post;
    $one=write(['title'=>$values['title']]);
    check($one['canUndo']&&$one['title']===$values['title']&&$one['description']===''&&$one===state(),'partial title');
    $two=write(['description'=>$values['description']]);
    check($two['title']===$one['title']&&$two['description']===$values['description']&&count($wpdb->rows)===1,'partial description');
    check($two===write($values)&&$wpdb->writes===2,'no-op retains prior history');
    $undo=write(['operation'=>'undo']);
    check($undo['title']===$one['title']&&$undo['description']===''&&!$undo['canUndo']&&$undo['revision']!==$one['revision'],'exact pair restored with new token');
    error_is(write(['operation'=>'undo']),'conflict',409);
    error_is(write($values,$one['revision']),'conflict',409);
    check($before===$wpdb->post&&count($purges)===9,'no post writes, scoped cache purge after each commit');
}elseif($scenario==='title-support'){
    $theme=false;
    check(state()['titleSupported']===false,'advertise unsupported title');
    error_is(write($values),'not_supported',422);
    $s=write(['description'=>'Description seule']);
    check(!$s['titleSupported']&&head()==="<meta name=\"description\" content=\"Description seule\">\n"&&title()==='','description independent of theme');
    $theme=true;
    error_is(write($values,$s['revision']),'conflict',409);
    $undo=write(['operation'=>'undo']);check(!$undo['canUndo']&&head()==='','no residual description');
}elseif($scenario==='concurrency'){
    $wpdb->onLock=static function($db){$db->post['post_title']='Concurrent title';};
    error_is(write($values),'conflict',409);
    $one=write($values);
    $wpdb->onLock=static function($db){$data=json_decode($db->rows[0]['meta_value'],true);$data['token']='other';$data['pair']['title']='Other';$db->rows[0]['meta_value']=wp_json_encode($data);};
    error_is(write(['operation'=>'undo'],$one['revision']),'conflict',409);
    check(state()['title']==='Other','concurrent state preserved');
    $wpdb->failure='cas';
    error_is(write(['title'=>'Updated']),'write_failed',500);
    check(state()['title']==='Other'&&$wpdb->writes===1,'compare failure');
}elseif($scenario==='storage'){
    $wpdb->engine='MyISAM';error_is(write($values),'storage_failed',503);$wpdb->engine='InnoDB';
    foreach(['write'=>'write_failed','verify'=>'verification_failed','commit'=>'verification_failed']as$failure=>$code){
        $wpdb->failure=$failure;error_is(write($values),$code,500);
        check($wpdb->rows===[]&&state()===$initial&&!$purges,'rollback '.$failure);
    }
    $wpdb->failure='';$one=write($values);$wpdb->rows[]=$wpdb->rows[0];
    check(state()===null&&head()==='','ambiguous rows unavailable');
    error_is(write($values,$one['revision']),'ambiguous_data',422);
    array_pop($wpdb->rows);$wpdb->rows[0]['meta_value']='{"version":3}';
    check(state()===null&&head()==='','unknown/corrupt format unavailable');
}elseif($scenario==='conflicts'){
    $one=write($values);check(head()!==''&&title()!=='','initial front active');
    foreach(['seo-by-rank-math','wordpress-seo','wp-seopress','all-in-one-seo-pack','autodescription','slim-seo','smartcrawl-seo']as$plugin){
        $plugins=[$plugin.'/plugin.php'];
        check(state()===null&&head()===''&&title()==='','disable '.$plugin);
        error_is(write($values,$one['revision']),'not_supported',422);
    }
    $plugins=[];$network=['wordpress-seo-premium/main.php'=>1];
    check(state()===null&&head()==='','network provider');
    $network=[];check(state()===$one,'values intact after provider is disabled');
    define('RANK_MATH_VERSION','test');
    check(state()===null&&head()===''&&$wpdb->writes===1,'provider in non-standard directory');
}elseif($scenario==='front'){
    write($values);
    check(head()==="<meta name=\"description\" content=\"Une description &quot;utile&quot; &amp; claire.\">\n",'escaped description');
    check(title()==='Métier &amp; équipe'&&title('Other')==='Other','escaped title, respect existing title filters');
    $other='<META content="Theme" NAME="Description">';
    check(head(static function()use($other){echo $other;})===$other,'preserve other callback without a duplicate');
    check(head(null,$other)===$other,'outer output already includes description');
    $html='<meta property="og:description" content="Social">';
    check(head(static function()use($html){echo $html;})===$html."<meta name=\"description\" content=\"Une description &quot;utile&quot; &amp; claire.\">\n",'social tag retained');
    $undo=write(['operation'=>'undo']);
    check(head()===''&&title()===''&&$undo['revision']!==$initial['revision'],'no rendering after undo; old revision never reused');
}elseif($scenario==='visibility'){
    $s=write($values);
    foreach(['admin','ajax','404','archive','feed','embed','preview','customize','part','paged']as$mode)check(head()===''&&title()==='','excluded '.$mode);
    $mode='';$_GET['elementor-preview']='12';check(head()==='','elementor preview');unset($_GET['elementor-preview']);
    foreach(['private','draft','pending','future','trash']as$status){
        $wpdb->post['post_status']=$status;
        check(head()===''&&state()===null,'inactive '.$status);
        error_is(write($values,$s['revision']),'not_supported',422);
    }
    $wpdb->post['post_status']='publish';$wpdb->post['post_password']='0';
    check(head()===''&&state()===null,'password protected');
    $wpdb->post['post_password']='';$wpdb->post['post_type']='attachment';
    check(head()===''&&state()===null,'media');
    $wpdb->post['post_type']='post';
    check(head()!==''&&title()!=='','also works on posts');
    $queried=13;check(title()===''&&head()==='','never reuse another post');
}elseif($scenario==='buffers'){
    write($values);
    check(head(static function(){echo 'before';ob_flush();echo 'after';})==='beforeafter','preserve partial flush');
    check(head(static function(){echo 'only';ob_end_flush();})==='only','never close an outer buffer');
    check(head(static function(){echo '<meta';})==='<meta','incomplete markup');
    check(head(static function(){ob_start();echo 'nested';ob_end_flush();})==="nested<meta name=\"description\" content=\"Une description &quot;utile&quot; &amp; claire.\">\n",'nested buffer');
    check(ob_get_level()===0,'no leaked buffers');
}else throw new Exception('Unknown scenario');
echo json_encode(['ok'=>true,'scenario'=>$scenario]);
