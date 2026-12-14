<?php
define('ABSPATH', __DIR__ . '/'); define('ARRAY_A', 'ARRAY_A');
class WP_Error {
    public $code; public $data;
    function __construct($code, $message, $data = array()) { $this->code=$code; $this->data=$data; }
    function get_error_code(){return $this->code;}
    function get_error_data(){return $this->data;}
}
function is_wp_error($value){return $value instanceof WP_Error;}
function __($message,$domain=null){return $message;}
$caps=array('edit'=>true,'publish'=>true,'logged'=>true,'loaded'=>true,'locked'=>false);
$actions=array();$fields=array();$routes=array();$purges=array();$after_purge=null;
function add_action($name,$callback){$GLOBALS['actions'][$name][]=$callback;}
function register_rest_field($types,$name,$settings){$GLOBALS['fields'][$name]=$settings;}
function register_rest_route($namespace,$route,$settings){$GLOBALS['routes'][$namespace.$route]=$settings;}
function is_user_logged_in(){return $GLOBALS['caps']['logged'];}
function current_user_can($cap,...$args){return $cap==='edit_post'?$GLOBALS['caps']['edit']:$GLOBALS['caps']['publish'];}
function did_action($name){return $GLOBALS['caps']['loaded']?1:0;}
function get_post($id){$state=$GLOBALS['wpdb']->state;return $id===$state['ID']?(object)$state:null;}
function get_post_meta($id,$key,$single){return $key==='_elementor_edit_mode'?$GLOBALS['wpdb']->mode:null;}
function get_post_type_object($type){return (object)array('cap'=>(object)array('publish_posts'=>$type==='page'?'publish_pages':'publish_posts'));}
function wp_check_post_lock($id){return $GLOBALS['caps']['locked']?7:false;}
function clean_post_cache($id){$GLOBALS['purges'][]='post:'.$id;}
function wp_cache_delete($id,$group){$GLOBALS['purges'][]=$group.':'.$id;}
function delete_post_meta($id,$key){$GLOBALS['purges'][]=$key;return true;}
function do_action($name,...$args){$GLOBALS['purges'][]=$name;if($name==='inrcy_elementor_after_verified_update'&&$GLOBALS['after_purge']){($GLOBALS['after_purge'])();}}
class FakeDb {
    public $posts='wp_posts';public $postmeta='wp_postmeta';public $state;public $mode='builder';public $writes=array();public $race=null;public $copies=1;
    function __construct($data){$this->state=array('ID'=>12,'post_type'=>'page','post_modified'=>'2026-12-14 15:00:00','post_modified_gmt'=>'2026-12-14 14:00:00','post_status'=>'publish','post_title'=>'Atelier','meta_id'=>31,'meta_value'=>$data);}
    function prepare($sql,...$args){return array('sql'=>$sql,'args'=>$args);}
    function get_results($query,$mode){check(strpos($query['sql'],'SELECT p.ID')!==false,'authoritative SELECT');return array_fill(0,$this->copies,$this->state);}
    function query($query){
        check(strpos($query['sql'],'INNER JOIN wp_postmeta mode_meta')!==false,'builder check must be atomic, without target-table subquery');
        check(substr_count($query['sql'],'BINARY')>=10,'byte-exact compare of data, modified, status and title');
        if($this->race){$race=$this->race;$this->race=null;$race($this);}
        $args=$query['args'];$s=$this->state;
        if($args[1]!==$s['meta_id']||$args[2]!==$s['ID']||$args[3]!==$s['meta_value']||$args[4]!==$s['post_modified']||$args[5]!==$s['post_modified_gmt']||$args[6]!==$s['post_status']||$args[7]!==$s['post_title']||$this->mode!=='builder'){return 0;}
        $this->state['meta_value']=$args[0];$this->writes[]=$args[0];return 1;
    }
}
class FakeRequest implements ArrayAccess {
    public $input;public $id;public $context;
    function __construct($input=array(),$id=12,$context='edit'){$this->input=$input;$this->id=$id;$this->context=$context;}
    function offsetExists(mixed $offset):bool{return $offset==='id';}
    function offsetGet(mixed $offset):mixed{return $offset==='id'?$this->id:null;}
    function offsetSet(mixed $offset,mixed $value):void{}
    function offsetUnset(mixed $offset):void{}
    function get_param($name){return $name==='context'?$this->context:null;}
    function get_body(){return json_encode($this->input);}
    function get_json_params(){return $this->input;}
}
function check($condition,$message){if(!$condition){throw new Exception($message);}}
function code($value,$expected,$status){check(is_wp_error($value),'expected WP_Error '.$expected);check($value->code==='inrcy_elementor_'.$expected,'error '.$value->code.' != '.$expected);check($value->data['status']===$status,'HTTP status');}
function data(){return array((object)array('id'=>'root','elType'=>'container','settings'=>(object)array('background_color'=>'#fff'),'elements'=>array(
    (object)array('id'=>'title1','elType'=>'widget','widgetType'=>'heading','settings'=>(object)array('title'=>'  Bonjour &amp; bienvenue  ','align'=>'center','link'=>(object)array('url'=>'https://example.com/a?x=1&y=2')),'elements'=>array()),
    (object)array('id'=>'copy1','elType'=>'widget','widgetType'=>'text-editor','settings'=>(object)array('editor'=>'<p title="1 > 0"> &nbsp; Bonjour <a href="/contact" id="link-1">notre atelier</a> ! </p>','__dynamic__'=>(object)array()),'elements'=>array()),
    (object)array('id'=>'button1','elType'=>'widget','widgetType'=>'button','settings'=>(object)array('text'=>'Contactez-nous','link'=>(object)array('url'=>'/contact')),'elements'=>array()),
    (object)array('id'=>'dynamic1','elType'=>'widget','widgetType'=>'heading','settings'=>(object)array('title'=>'Texte dynamique','__dynamic__'=>(object)array('title'=>'[elementor-tag]')),'elements'=>array()),
    (object)array('id'=>'atomic1','elType'=>'widget','widgetType'=>'e-heading','settings'=>(object)array('title'=>(object)array('$$type'=>'html-v3','value'=>(object)array('content'=>(object)array('$$type'=>'string','value'=>'<h2>Texte atomique</h2>')))),'elements'=>array())
)) );}
function reset_fixture($input=null){
    $GLOBALS['caps']=array('edit'=>true,'publish'=>true,'logged'=>true,'loaded'=>true,'locked'=>false);$GLOBALS['purges']=array();$GLOBALS['after_purge']=null;
    $GLOBALS['wpdb']=new FakeDb($input??json_encode(data(),JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES|JSON_PRETTY_PRINT));
}
function change($key,$text,$revision=null){$state=INRCY_Elementor::read_state(12);return INRCY_Elementor::update(new FakeRequest(array('revision'=>$revision??$state['revision'],'changes'=>array(array('key'=>$key,'text'=>$text)))),'page');}
reset_fixture();
require dirname(__DIR__,2).'/ops/wordpress-elementor/inrcy-elementor/inrcy-elementor.php';
$scenario=$argv[1]??'';
try {
    if($scenario==='registration'){
        INRCY_Elementor::register();check(count($routes)===2,'pages/posts routes');$field=$fields['inrcy_elementor'];check($field['schema']['context']===array('edit'),'edit-only schema');check(!isset($field['update_callback']),'REST field cannot bypass guarded write');
        $get=$field['get_callback'];check($get(array('id'=>12),'',new FakeRequest(array(),12,'view'))===null,'no public field');
        $caps['logged']=false;$caps['edit']=false;check($get(array('id'=>12),'',new FakeRequest())===null,'no private data for anonymous');
        reset_fixture();$state=INRCY_Elementor::read_state(12);check($state['version']===1&&preg_match('/^[a-f0-9]{64}$/D',$state['revision']),'revision protocol');
        check(array_column($state['items'],'key')===array('title1:title:0','copy1:editor:0','copy1:editor:1','copy1:editor:2','button1:text:0','atomic1:title:0'),'ordered supported static leaves');
        check($state['items'][0]['text']==='Bonjour & bienvenue','decoded and trimmed');
    } elseif($scenario==='preserve'){
        $before=$wpdb->state['meta_value'];$state=INRCY_Elementor::read_state(12);
        $result=INRCY_Elementor::update(new FakeRequest(array('revision'=>$state['revision'],'changes'=>array(array('key'=>'copy1:editor:0','text'=>'Découvrez'),array('key'=>'copy1:editor:1','text'=>'nos créations'),array('key'=>'title1:title:0','text'=>'Bienvenue à l’atelier')))),'page');
        check($result===array('id'=>12,'ok'=>true),'verified result');$saved=json_decode($wpdb->state['meta_value']);$old=json_decode($before);
        check($saved[0]->elements[1]->settings->editor==='<p title="1 > 0"> &nbsp; Découvrez <a href="/contact" id="link-1">nos créations</a> ! </p>','markup attributes URLs comments and edge whitespace preserved');
        check($saved[0]->elements[0]->settings->title==='  Bienvenue à l’atelier  ','edge whitespace');
        $old[0]->elements[1]->settings->editor=$saved[0]->elements[1]->settings->editor;$old[0]->elements[0]->settings->title=$saved[0]->elements[0]->settings->title;check($old==$saved,'all nonedited settings unchanged');
        check(count($wpdb->writes)===1,'one CAS');check(in_array('_elementor_css',$purges,true)&&in_array('post_meta:12',$purges,true),'CSS/meta cache invalidated');check($wpdb->state['post_status']==='publish','status unchanged');
        check(change('atomic1:title:0','Nouveau titre')===array('id'=>12,'ok'=>true),'typed html-v3');
    } elseif($scenario==='permissions'){
        foreach(array('logged','edit','loaded')as$cap){reset_fixture();$caps[$cap]=false;check(is_wp_error(INRCY_Elementor::read_state(12)),'refuse '.$cap);check(count($wpdb->writes)===0,'no writes');}
        reset_fixture();$caps['publish']=false;code(change('title1:title:0','Nouveau'),'forbidden',403);
        $wpdb->state['post_status']='draft';check(change('title1:title:0','Brouillon corrigé')===array('id'=>12,'ok'=>true),'draft editable without publishing');check($wpdb->state['post_status']==='draft','draft never published');
        reset_fixture();$caps['locked']=true;code(change('title1:title:0','Nouveau'),'locked',409);
        reset_fixture();$state=INRCY_Elementor::read_state(12);code(INRCY_Elementor::update(new FakeRequest(array('revision'=>$state['revision'],'changes'=>array(array('key'=>'title1:title:0','text'=>'Nouveau')))),'post'),'not_found',404);
    } elseif($scenario==='conflicts'){
        reset_fixture();$state=INRCY_Elementor::read_state(12);$wpdb->state['post_title']='Concurrent';code(change('title1:title:0','Nouveau',$state['revision']),'conflict',409);check(count($wpdb->writes)===0,'stale read rejected');
        foreach(array('post_title','post_status','post_modified','post_modified_gmt','meta_value')as$key){reset_fixture();$wpdb->race=function($db)use($key){$db->state[$key].=' concurrent';};code(change('title1:title:0','Nouveau'),'conflict',409);check(count($wpdb->writes)===0,'atomic '.$key.' compare');}
        reset_fixture();$wpdb->race=function($db){$db->mode='classic';};code(change('title1:title:0','Nouveau'),'conflict',409);
        reset_fixture();$after_purge=function()use($wpdb){$wpdb->state['meta_value'].=' ';};code(change('title1:title:0','Nouveau'),'verification_failed',500);check(count($wpdb->writes)===1,'failed readback never rewrites another edit');
    } elseif($scenario==='invalid'){
        $bad=array(array(array('key'=>'title1:title:0','text'=>'Nouveau'),array('key'=>'title1:title:0','text'=>'Autre')),array(array('key'=>'title1:title:0','text'=>'[shortcode]')),array(array('key'=>'title1:title:0','text'=>'')),array(array('key'=>'title1:title:0','text'=>'x','status'=>'publish')),array(array('key'=>'dynamic1:title:0','text'=>'Interdit')),array(array('key'=>'title1:link:0','text'=>'https://evil.example')),array(array('key'=>'title1:title:0','text'=>str_repeat('x',8001))));
        foreach($bad as$changes){reset_fixture();$state=INRCY_Elementor::read_state(12);$result=INRCY_Elementor::update(new FakeRequest(array('revision'=>$state['revision'],'changes'=>$changes)),'page');check(is_wp_error($result),'malformed changes refused');check(count($wpdb->writes)===0,'malformed never written');}
        reset_fixture();$state=INRCY_Elementor::read_state(12);code(INRCY_Elementor::update(new FakeRequest(array('revision'=>$state['revision'],'changes'=>array(array('key'=>'title1:title:0','text'=>'Nouveau')),'post_status'=>'publish')),'page'),'invalid_request',400);
        reset_fixture();$d=data();$d[0]->elements[1]->id='title1';$wpdb->state['meta_value']=json_encode($d);code(INRCY_Elementor::read_state(12),'ambiguous_data',422);
        reset_fixture();$wpdb->copies=2;code(INRCY_Elementor::read_state(12),'not_supported',422);
        reset_fixture();check(change('title1:title:0','<img src=x onerror=alert(1)>')===array('id'=>12,'ok'=>true),'injection encoded as text');check(strpos(json_decode($wpdb->state['meta_value'])[0]->elements[0]->settings->title,'&lt;img')!==false,'no injected markup');
    } elseif($scenario==='atomic'){
        $d=data();$d[0]->elements[4]->settings->title=(object)array('$$type'=>'string','value'=>'Simple atomique','disabled'=>false);reset_fixture(json_encode($d));check(change('atomic1:title:0','Atomique corrigé')===array('id'=>12,'ok'=>true),'typed string');
        $d[0]->elements[4]->settings->title=(object)array('$$type'=>'query','value'=>(object)array('text'=>'Dynamique'));reset_fixture(json_encode($d));$s=INRCY_Elementor::read_state(12);check(!in_array('atomic1:title:0',array_column($s['items'],'key'),true),'query stays protected');
        $d[0]->elements[4]->settings->title=(object)array('$$type'=>'string','value'=>'Désactivé','disabled'=>true);reset_fixture(json_encode($d));$s=INRCY_Elementor::read_state(12);check(!in_array('atomic1:title:0',array_column($s['items'],'key'),true),'disabled typed prop stays protected');
    } else {throw new Exception('Unknown test scenario');}
    echo json_encode(array('ok'=>true,'scenario'=>$scenario));
}catch(Throwable $error){fwrite(STDERR,$scenario.': '.$error->getMessage()."\n");exit(1);}
