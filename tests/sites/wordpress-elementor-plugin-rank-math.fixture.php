<?php
namespace RankMath { class Common { public function hide_rank_math_meta($protected,$key){return str_starts_with($key,'rank_math_')||$protected;} } }
namespace RankMath\Rest {
 class Rest_Helper {
  public static function can_edit_post($id){return $id===12&&empty($GLOBALS['deny_post']);}
  public static function can_edit_meta_key($key){return ($GLOBALS['deny_key']??null)!==$key&&current_user_can('rank_math_onpage_general');}
 }
}
namespace {
define('ABSPATH', __DIR__ . '/'); define('ARRAY_A','ARRAY_A');
$scenario=$argv[1]??'';
if($scenario!=='inactive'){define('RANK_MATH_VERSION','test');function rank_math(){return new stdClass();}}
class WP_Error{public $code;public $data;function __construct($code,$message,$data){$this->code=$code;$this->data=$data;}function get_error_code(){return $this->code;}}
function is_wp_error($v){return $v instanceof WP_Error;}function __($s,$domain){return $s;}
$caps=array('logged'=>true,'edit_post'=>true,'rank_math_title'=>true,'rank_math_description'=>true,'rank_math_onpage_general'=>true,'publish_pages'=>true,'publish_posts'=>true,'locked'=>false);
$wp_filter=array();$user=(object)array('ID'=>18,'allcaps'=>array('edit_published_pages'=>true));
function has_filter($hook){return isset($GLOBALS['wp_filter'][$hook]);}
function is_protected_meta($key,$type){return $type==='post'&&has_filter('is_protected_meta')&&str_starts_with($key,'rank_math_');}
function wp_get_current_user(){return $GLOBALS['user'];}function get_current_user_id(){return wp_get_current_user()->ID;}
function map_meta_cap($cap,$uid,$id,$key=null){
 check($uid===18&&$id===12,'must check actual account and page');
 if($cap==='edit_post')return array('edit_published_pages');
 return $GLOBALS['mapping']??array('edit_published_pages','edit_post_meta');
}
function apply_filters($hook,$allcaps,$required,$args,$user){
 check($hook==='user_has_cap'&&$args===array('edit_post_meta',18,12,$args[3])&&$user===wp_get_current_user(),'capability context');
 if(isset($GLOBALS['remove_cap']))unset($allcaps[$GLOBALS['remove_cap']]);
 return $allcaps;
}
function current_user_can($cap,...$args){return $GLOBALS['caps'][$cap==='edit_post_meta'?$args[1]:$cap]??false;}
function is_user_logged_in(){return $GLOBALS['caps']['logged'];}function wp_check_post_lock($id){return $GLOBALS['caps']['locked']?7:false;}
function get_post($id){return $id===12?(object)$GLOBALS['wpdb']->post:null;}
function get_post_type_object($type){return(object)array('cap'=>(object)array('publish_posts'=>$type==='page'?'publish_pages':'publish_posts'));}
function wp_json_encode($v){return json_encode($v,JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES);}function wp_generate_uuid4(){return bin2hex(random_bytes(16));}
function clean_post_cache($id){}function wp_cache_delete($id,$group){}function do_action(...$args){}
function add_action(...$args){}function register_rest_field($types,$name,$settings){$GLOBALS['field']=$settings;}function register_rest_route($namespace,$route,$settings){$GLOBALS['route']=array($namespace,$route,$settings);}
function check($v,$message){if(!$v)throw new Exception($message);}
function code($v,$code,$status){check(is_wp_error($v),'expected error '.$code);check($v->code==='inrcy_rank_math_'.$code,'actual '.$v->code);check($v->data['status']===$status,'status');}
class Request{private $input;function __construct($input){$this->input=$input;}function get_url_params(){return array('id'=>12);}function get_json_params(){return $this->input;}function get_body(){return wp_json_encode($this->input);}function get_param($key){return $key==='context'?($this->input['context']??'edit'):null;}}
class Db{
 public $posts='wp_posts';public $postmeta='wp_postmeta';public $last_error='';public $post;public $rows;public $transaction=null;public $writes=0;public $rollback=0;public $reads=0;public $fail=0;public $corrupt=0;public $onLock=null;public $engine='InnoDB';
 function __construct(){$this->post=array('ID'=>'12','post_type'=>'page','post_status'=>'publish','post_title'=>'Visible title','post_modified'=>'2026-12-14 12:00:00','post_modified_gmt'=>'2026-12-14 11:00:00');$this->rows=array(array('meta_id'=>'31','meta_key'=>'rank_math_title','meta_value'=>'%title% & native'),array('meta_id'=>'32','meta_key'=>'rank_math_description','meta_value'=>'Old description'));}
 function prepare($sql,...$args){return array($sql,$args);}
 function get_row($q,$type){if(strpos($q[0],'FOR UPDATE')!==false&&$this->onLock){$cb=$this->onLock;$this->onLock=null;$cb($this);$this->transaction=serialize(array($this->post,$this->rows));}return $this->post;}
 function get_results($q,$type){if(strpos($q[0],'SHOW TABLE STATUS')===0)return array(array('Name'=>$this->posts,'Engine'=>$this->engine),array('Name'=>$this->postmeta,'Engine'=>$this->engine));$this->reads++;if($this->corrupt===$this->reads)$this->rows[0]['meta_value']='Concurrent corruption';return $this->rows;}
 function insert($table,$row,$formats){$this->writes++;if($this->fail===$this->writes)return false;$this->rows[]=array('meta_id'=>(string)(100+count($this->rows)),'meta_key'=>$row['meta_key'],'meta_value'=>$row['meta_value']);return 1;}
 function query($q){
  if(is_string($q)){if($q==='START TRANSACTION'){$this->transaction=serialize(array($this->post,$this->rows));return 0;}if($q==='ROLLBACK'){list($this->post,$this->rows)=unserialize($this->transaction);$this->rollback++;$this->transaction=null;return 0;}if($q==='COMMIT'){$this->transaction=null;return 0;}throw new Exception('unknown transaction');}
  $this->writes++;if($this->fail===$this->writes)return false;
  list($sql,$args)=$q;$delete=strpos($sql,'DELETE')===0;
  if($delete){list($mid,$id,$key,$old)=$args;$next=null;}else{list($next,$mid,$id,$key,$old)=$args;}
  check(strpos($sql,'BINARY meta_value=BINARY')!==false,'exact comparison');
  foreach($this->rows as$i=>$row){if((int)$row['meta_id']===$mid&&$row['meta_key']===$key&&$row['meta_value']===$old){if($delete)array_splice($this->rows,$i,1);else$this->rows[$i]['meta_value']=$next;return 1;}}
  return 0;
 }
}
$wpdb=new Db();
require dirname(__DIR__,2).'/ops/wordpress-elementor/inrcy-elementor/rank-math.php';
function state(){return INRCY_Rank_Math::read_state(12);}function write($patch,$revision=null){return INRCY_Rank_Math::update(new Request(array_merge(array('revision'=>$revision??state()['revision'],'operation'=>'apply'),$patch)));}
function private_field(){INRCY_Rank_Math::register();return $GLOBALS['field']['get_callback'](array('id'=>12),'',new Request(array()));}
function denied(){
 $before=$GLOBALS['wpdb']->writes;
 check(private_field()===array('unavailable'=>'permissions'),'minimal editor diagnostic only');
 code(write(array('title'=>'Denied'),str_repeat('a',64)),'forbidden',403);
 check($GLOBALS['wpdb']->writes===$before,'no unauthorized writes');
}
try{
 if($scenario==='private'){
  INRCY_Rank_Math::register();check($field['schema']['context']===array('edit')&&!isset($field['update_callback']),'field read only and private');check($route[0]==='inrcy-elementor/v1'&&strpos($route[1],'/rank-math/')===0,'namespace');
  $get=$field['get_callback'];check($get(array('id'=>12),'',new Request(array('context'=>'view')))===null,'public hidden');$s=state();check(preg_match('/^[a-f0-9]{64}$/D',$s['revision'])&&$s['title']==='%title% & native'&&!$s['canUndo'],'raw title no expansion');
  foreach(array('logged','edit_post')as$cap){$caps[$cap]=false;check(private_field()===null,'no unauthorized field');code(INRCY_Rank_Math::allowed(12,true),'forbidden',403);$caps[$cap]=true;}
  foreach(array('rank_math_title','rank_math_description','rank_math_onpage_general')as$cap){$caps[$cap]=false;denied();$caps[$cap]=true;}
  $deny_post=true;denied();$deny_post=false;$deny_key='rank_math_title';denied();unset($deny_key);
  $caps['publish_pages']=false;code(write(array('title'=>'Denied')),'forbidden',403);$wpdb->post['post_status']='draft';check(!is_wp_error(write(array('title'=>'Draft SEO'))),'draft editable');check($wpdb->post['post_status']==='draft','never publish');
 }elseif($scenario==='inactive'){code(state(),'not_supported',422);check(private_field()===array('unavailable'=>'inactive'),'no plugin diagnostic');$caps['edit_post']=false;check(private_field()===null,'inactive hidden');check($wpdb->writes===0,'no unsupported writes');
 }elseif($scenario==='protected'){
  $caps['rank_math_title']=$caps['rank_math_description']=false;$caps['manage_options']=true;
  denied(); // No standard Rank Math protection. Do not ignore a generic denial.
  $wp_filter['is_protected_meta']=(object)array('callbacks'=>array(10=>array(array('function'=>array(new \RankMath\Common(),'hide_rank_math_meta')))));
  $original=serialize(array($user,$wp_filter));
  $before=private_field();check(isset($before['revision']),'native protected metadata visible to authorized admin');
  $applied=write(array('description'=>'New description'));check($applied['description']==='New description'&&$applied['title']===$before['title'],'protected partial apply');
  $undone=INRCY_Rank_Math::update(new Request(array('revision'=>$applied['revision'],'operation'=>'undo')));check($undone['description']===$before['description'],'protected undo');
  foreach(array('manage_options','publish_pages','rank_math_onpage_general') as $cap){$caps[$cap]=false;denied();$caps[$cap]=true;}
  foreach(array('rank_math_title','rank_math_description') as $key){
   $deny_key=$key;denied();unset($deny_key);
   foreach(array("auth_post_meta_{$key}","auth_post_meta_{$key}_for_page","auth_post_page_meta_{$key}") as $hook){$wp_filter[$hook]=true;denied();unset($wp_filter[$hook]);}
  }
  $wp_filter['is_protected_meta']->callbacks[20]=array(array('function'=>'custom_protection'));denied();unset($wp_filter['is_protected_meta']->callbacks[20]);
  foreach(array(array('do_not_allow'),array('edit_published_pages','edit_post_meta','extra_permission'),array('edit_published_pages'))as$mapping){denied();}unset($mapping);
  foreach(array('edit_post_meta','edit_published_pages')as$remove_cap){denied();}unset($remove_cap);
  $user->allcaps['edit_post_meta']=false;denied();unset($user->allcaps['edit_post_meta']);
  check(serialize(array($user,$wp_filter))===$original,'roles, current user and filters unchanged');
 }elseif($scenario==='diagnostics'){
  $wpdb->post['post_status']='trash';check(private_field()===array('unavailable'=>'unsupported'),'status diagnostic');
  $wpdb=new Db();$wpdb->last_error='sensitive database failure';check(private_field()===array('unavailable'=>'storage'),'no error leakage');
  foreach(array(str_repeat('x',16385),"\xff",null)as$invalid){$wpdb=new Db();$wpdb->rows[0]['meta_value']=$invalid;check(private_field()===array('unavailable'=>'unsupported'),'invalid data distinct from duplicates');}
  foreach(array('rank_math_title','rank_math_description',INRCY_Rank_Math::HISTORY_KEY)as$key){
   $wpdb=new Db();$s=state();if($key===INRCY_Rank_Math::HISTORY_KEY)$wpdb->rows[]=array('meta_id'=>'70','meta_key'=>$key,'meta_value'=>'old');
   $wpdb->rows[]=array('meta_id'=>'71','meta_key'=>$key,'meta_value'=>'second row');
   check(private_field()===array('unavailable'=>'ambiguous'),'duplicate diagnostic');
   code(write(array('description'=>'No'),$s['revision']),'ambiguous_data',422);check($wpdb->writes===0,'no duplicate writes');
  }
 }elseif($scenario==='apply-undo'){
  $original=$wpdb->rows;$post=$wpdb->post;$before=state();$applied=write(array('title'=>'Reviewed native title'));check($applied['title']==='Reviewed native title'&&$applied['description']==='Old description'&&$applied['canUndo'],'partial patch');check($wpdb->post===$post,'no post fields touched');
  code(write(array('description'=>'Stale'),$before['revision']),'conflict',409);
  $undone=INRCY_Rank_Math::update(new Request(array('revision'=>$applied['revision'],'operation'=>'undo')));check($undone['title']===$before['title']&&$undone['description']===$before['description']&&!$undone['canUndo'],'exact native undo');check($undone['revision']!==$before['revision'],'ABA proof');check(array_slice($wpdb->rows,0,2)===$original,'original rows preserved');
  $applied=write(array('title'=>'','description'=>''));check($applied['title']===''&&$applied['description']==='','empty defaults allowed');$wpdb->rows[0]['meta_value']='Native external edit';check(!state()['canUndo'],'external edit invalidates undo');code(INRCY_Rank_Math::update(new Request(array('revision'=>state()['revision'],'operation'=>'undo'))),'conflict',409);
  $wpdb=new Db();$wpdb->rows=array();$before=state();$applied=write(array('description'=>'Brand new'));$undone=INRCY_Rank_Math::update(new Request(array('revision'=>$applied['revision'],'operation'=>'undo')));check($undone['title']===''&&$undone['description']===''&&count($wpdb->rows)===1,'undo deletes previously missing keys only');
 }elseif($scenario==='validation'){
  foreach(array(array('title'=>str_repeat('中',201)),array('description'=>str_repeat('x',501)),array('title'=>'<b>HTML</b>'),array('title'=>'&lt;script&gt;'),array('description'=>'[shortcode]'),array('title'=>"line\nline"),array('title'=>"A\u{202e}B"),array('title'=>' trailing '),array('title'=>null),array('title'=>'ok','status'=>'publish'))as$bad){check(is_wp_error(write($bad)),'invalid payload');check($wpdb->writes===0,'no invalid writes');}
  check(!is_wp_error(write(array('title'=>str_repeat('中',200),'description'=>str_repeat('é',500)))),'unicode limits');$caps['locked']=true;code(write(array('title'=>'Locked')),'locked',409);
 }elseif($scenario==='conflicts'){
  $s=state();$wpdb->onLock=function($db){$db->rows[0]['meta_value']='Native concurrently saved';};code(write(array('title'=>'New'),$s['revision']),'conflict',409);check($wpdb->writes===0&&$wpdb->rows[0]['meta_value']==='Native concurrently saved','native concurrent save preserved');
  $wpdb=new Db();$wpdb->rows[]=$wpdb->rows[0];code(state(),'ambiguous_data',422);
 }elseif($scenario==='rollback'){
  foreach(array(1,2,3)as$fail){$wpdb=new Db();$before=$wpdb->rows;$wpdb->fail=$fail;code(write(array('title'=>'New title','description'=>'New description')),'write_failed',500);check($wpdb->rows===$before&&$wpdb->rollback===1,'pair and history rolled back');}
  $wpdb=new Db();$before=$wpdb->rows;$wpdb->corrupt=3;code(write(array('title'=>'New')),'verification_failed',500);check($wpdb->rows===$before,'readback failure rolls back');
  $wpdb=new Db();$wpdb->engine='MyISAM';code(write(array('title'=>'New')),'storage_failed',503);check($wpdb->writes===0,'nontransactional denied');
 }else{throw new Exception('unknown scenario');}
 echo json_encode(array('ok'=>true,'scenario'=>$scenario));
}catch(Throwable$error){fwrite(STDERR,$error->getMessage()."\n".$error->getTraceAsString());exit(1);}
}
