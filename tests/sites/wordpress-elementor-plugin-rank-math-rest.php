<?php
/** Run only with WP-CLI eval-file against a disposable local WordPress. */
if ( ! defined('WP_CLI') || ! WP_CLI || ! defined('WP_HTTP_BLOCK_EXTERNAL') || ! WP_HTTP_BLOCK_EXTERNAL || strpos(ABSPATH,'plugin-check-env')===false ) { throw new Exception('Disposable blocked-network WordPress required.'); }
global $reports, $failures, $wpdb;
$reports=array();$failures=0;
function inrcy_rm_assert($value,$message){if(!$value)throw new Exception($message);}
function inrcy_rm_rest($method,$route,$body=null,$params=array()){$request=new WP_REST_Request($method,$route);foreach($params as$key=>$value)$request->set_param($key,$value);if($body!==null){$request->set_header('content-type','application/json');$request->set_body(wp_json_encode($body));}return rest_do_request($request);}
function inrcy_rm_case($name,$callback){global$reports,$failures;try{$reports[]=array('name'=>$name,'ok'=>true,'detail'=>$callback());}catch(Throwable$error){$failures++;$reports[]=array('name'=>$name,'ok'=>false,'error'=>$error->getMessage());}}
$admin=get_user_by('login','localcheck');wp_set_current_user($admin->ID);
inrcy_rm_assert(defined('RANK_MATH_VERSION')&&class_exists('INRCY_Rank_Math'),'official Rank Math and companion active');
$ids=array();
foreach(array('page'=>'publish','post'=>'publish','draft'=>'draft')as$kind=>$status){$id=wp_insert_post(array('post_title'=>'Visible native title '.$kind,'post_content'=>'Original untouched body','post_type'=>$kind==='post'?'post':'page','post_status'=>$status),true);inrcy_rm_assert(!is_wp_error($id),'create disposable post');$ids[$kind]=$id;update_post_meta($id,'rank_math_title','%title% %sep% native');update_post_meta($id,'rank_math_description','Native original description');update_post_meta($id,'rank_math_canonical_url','https://example.test/unchanged/');update_post_meta($id,'rank_math_robots',array('noindex'));}
foreach(array('page'=>'pages','post'=>'posts','draft'=>'pages')as$kind=>$route){
 inrcy_rm_case('real REST apply, conflict and exact undo '.$kind,function()use($ids,$kind,$route){global$wpdb;
  $id=$ids[$kind];$get=inrcy_rm_rest('GET','/wp/v2/'.$route.'/'.$id,null,array('context'=>'edit'));$state=$get->get_data()['inrcy_rank_math'];inrcy_rm_assert(is_array($state)&&!$state['canUndo'],'private native field');
  $post=get_post($id,ARRAY_A);$saved=inrcy_rm_rest('POST','/inrcy-elementor/v1/rank-math/'.$id,array('revision'=>$state['revision'],'operation'=>'apply','title'=>'Reviewed SEO '.$kind,'description'=>'Reviewed native description '.$kind));
  inrcy_rm_assert($saved->get_status()===200,'apply '.$saved->get_status().' '.wp_json_encode($saved->get_data()).' '.$wpdb->last_error);$next=$saved->get_data();inrcy_rm_assert($next['canUndo']&&$next['title']==='Reviewed SEO '.$kind,'readback');
  inrcy_rm_assert(get_post_meta($id,'rank_math_title',true)===$next['title']&&get_post_meta($id,'rank_math_description',true)===$next['description'],'native key persistence');inrcy_rm_assert(get_post($id,ARRAY_A)===$post,'post and status unchanged');
  inrcy_rm_assert(get_post_meta($id,'rank_math_canonical_url',true)==='https://example.test/unchanged/'&&get_post_meta($id,'rank_math_robots',true)===array('noindex'),'other Rank Math settings preserved');
  $stale=inrcy_rm_rest('POST','/inrcy-elementor/v1/rank-math/'.$id,array('revision'=>$state['revision'],'operation'=>'apply','title'=>'Stale'));inrcy_rm_assert($stale->get_status()===409,'stale denied');
  $undo=inrcy_rm_rest('POST','/inrcy-elementor/v1/rank-math/'.$id,array('revision'=>$next['revision'],'operation'=>'undo'));inrcy_rm_assert($undo->get_status()===200,'undo '.wp_json_encode($undo->get_data()));$restored=$undo->get_data();
  inrcy_rm_assert($restored['title']===$state['title']&&$restored['description']===$state['description']&&!$restored['canUndo']&&$restored['revision']!==$state['revision'],'exact templates restored and revision not reused');return array('apply'=>200,'stale'=>409,'undo'=>200,'status'=>get_post_status($id));
 });
}
inrcy_rm_case('anonymous visibility and per-key meta capability denial',function()use($ids,$admin){$id=$ids['page'];$before=INRCY_Rank_Math::read_state($id);wp_set_current_user(0);$view=inrcy_rm_rest('GET','/wp/v2/pages/'.$id)->get_data();inrcy_rm_assert(!array_key_exists('inrcy_rank_math',$view),'public field absent');$write=inrcy_rm_rest('POST','/inrcy-elementor/v1/rank-math/'.$id,array('revision'=>$before['revision'],'operation'=>'apply','title'=>'Denied'));inrcy_rm_assert($write->get_status()===403,'anonymous denied');wp_set_current_user($admin->ID);
 $filter=function($caps,$cap,$user_id,$args){return $cap==='edit_post_meta'&&($args[1]??null)==='rank_math_description'?array('do_not_allow'):$caps;};add_filter('map_meta_cap',$filter,100,4);try{$get=inrcy_rm_rest('GET','/wp/v2/pages/'.$id,null,array('context'=>'edit'))->get_data();inrcy_rm_assert(($get['inrcy_rank_math']??null)===array('unavailable'=>'permissions'),'one forbidden key hides full pair');$write=inrcy_rm_rest('POST','/inrcy-elementor/v1/rank-math/'.$id,array('revision'=>$before['revision'],'operation'=>'apply','title'=>'Denied'));inrcy_rm_assert($write->get_status()===403,'partial request still requires both native meta rights');}finally{remove_filter('map_meta_cap',$filter,100);}return array('anonymous'=>403,'metaDenied'=>403);});
inrcy_rm_case('Rank Math protected keys, capabilities and explicit vetoes',function()use($ids){
 $id=$ids['page'];
 $native=is_protected_meta('rank_math_title','post');
 $before=INRCY_Rank_Math::read_state($id);
 inrcy_rm_assert(!is_wp_error($before)&&current_user_can('rank_math_onpage_general'),'Rank Math editor required');
 if($native)inrcy_rm_assert(!current_user_can('edit_post_meta',$id,'rank_math_title'),'protected path requires native Rank Math rights');
 $vetoes=array(
  'auth_post_meta_rank_math_title'=>'__return_false',
  'auth_post_meta_rank_math_description_for_page'=>'__return_false',
  'map_meta_cap'=>function($caps,$cap){return $cap==='rank_math_onpage_general'?array('do_not_allow'):$caps;},
  'user_has_cap'=>function($caps,$required,$args){if($args[0]==='edit_post_meta')unset($caps['edit_published_pages']);return $caps;},
 );
 if($native)$vetoes['is_protected_meta']='__return_true';
 foreach($vetoes as $hook=>$veto){
  add_filter($hook,$veto,100,3);
  try{
   $get=inrcy_rm_rest('GET','/wp/v2/pages/'.$id,null,array('context'=>'edit','_fields'=>'id,inrcy_rank_math'))->get_data();
   inrcy_rm_assert(($get['inrcy_rank_math']??null)===array('unavailable'=>'permissions'),'minimal editor diagnostic '.$hook);
   $write=inrcy_rm_rest('POST','/inrcy-elementor/v1/rank-math/'.$id,array('revision'=>$before['revision'],'operation'=>'apply','title'=>'Denied'));
   inrcy_rm_assert($write->get_status()===403,'veto '.$hook);
  }finally{remove_filter($hook,$veto,100);}
 }
 inrcy_rm_assert($before===INRCY_Rank_Math::read_state($id),'denials left data intact');
 return array('protected'=>$native,'vetoes'=>count($vetoes));
});
inrcy_rm_case('duplicate native rows refuse both read and partial write',function()use($ids){
 $id=$ids['page'];$before=INRCY_Rank_Math::read_state($id);
 $duplicate=add_post_meta($id,'rank_math_description','Duplicate sample');
 try{
  inrcy_rm_assert($duplicate&&count(get_post_meta($id,'rank_math_description',false))===2,'two native rows');
  $get=inrcy_rm_rest('GET','/wp/v2/pages/'.$id,null,array('context'=>'edit'))->get_data();
  inrcy_rm_assert(($get['inrcy_rank_math']??null)===array('unavailable'=>'ambiguous'),'duplicate diagnostic only');
  $write=inrcy_rm_rest('POST','/inrcy-elementor/v1/rank-math/'.$id,array('revision'=>$before['revision'],'operation'=>'apply','title'=>'Denied'));
  inrcy_rm_assert($write->get_status()===422,'duplicate blocks partial write');
 }finally{if($duplicate)delete_metadata_by_mid('post',$duplicate);}
 inrcy_rm_assert($before===INRCY_Rank_Math::read_state($id),'native pair preserved');
 return array('duplicate'=>422);
});
inrcy_rm_case('native external editing disables undo and injection is rejected',function()use($ids){$id=$ids['page'];$s=INRCY_Rank_Math::read_state($id);$applied=inrcy_rm_rest('POST','/inrcy-elementor/v1/rank-math/'.$id,array('revision'=>$s['revision'],'operation'=>'apply','title'=>'Companion title'))->get_data();update_post_meta($id,'rank_math_description','Outside native edit');$s=INRCY_Rank_Math::read_state($id);inrcy_rm_assert(!$s['canUndo'],'external edit invalidates history');$undo=inrcy_rm_rest('POST','/inrcy-elementor/v1/rank-math/'.$id,array('revision'=>$s['revision'],'operation'=>'undo'));inrcy_rm_assert($undo->get_status()===409,'undo refused');$bad=inrcy_rm_rest('POST','/inrcy-elementor/v1/rank-math/'.$id,array('revision'=>$s['revision'],'operation'=>'apply','title'=>'&lt;script&gt;'));inrcy_rm_assert($bad->get_status()===400&&INRCY_Rank_Math::read_state($id)===$s,'encoded HTML refused before writing');return array('undo'=>409,'injection'=>400);});
inrcy_rm_case('actual database failure rolls back both native keys and history',function()use($ids){global$wpdb;$id=$ids['post'];$before=INRCY_Rank_Math::read_state($id);$history=get_post_meta($id,INRCY_Rank_Math::HISTORY_KEY,true);$old=$wpdb->suppress_errors(true);$hit=false;
 $filter=function($query)use(&$hit){if(!$hit&&strpos($query,'UPDATE')===0&&strpos($query,"meta_key='rank_math_description'")!==false){$hit=true;return 'UPDATE inrcy_deliberately_absent_local_table SET impossible=1';}return $query;};add_filter('query',$filter,100);
 try{$response=inrcy_rm_rest('POST','/inrcy-elementor/v1/rank-math/'.$id,array('revision'=>$before['revision'],'operation'=>'apply','title'=>'Must rollback','description'=>'Force local failure'));}finally{remove_filter('query',$filter,100);$wpdb->suppress_errors($old);}
 inrcy_rm_assert($hit&&$response->get_status()===500,'write failure surfaced');inrcy_rm_assert(INRCY_Rank_Math::read_state($id)===$before&&get_post_meta($id,INRCY_Rank_Math::HISTORY_KEY,true)===$history,'whole transaction restored');return array('failure'=>500,'rolledBack'=>true);});
inrcy_rm_case('previously absent keys restore true absence',function()use($ids){$id=$ids['draft'];delete_post_meta($id,'rank_math_title');delete_post_meta($id,'rank_math_description');$s=INRCY_Rank_Math::read_state($id);$save=inrcy_rm_rest('POST','/inrcy-elementor/v1/rank-math/'.$id,array('revision'=>$s['revision'],'operation'=>'apply','description'=>'New native description'));inrcy_rm_assert($save->get_status()===200,'insert description');$undo=inrcy_rm_rest('POST','/inrcy-elementor/v1/rank-math/'.$id,array('revision'=>$save->get_data()['revision'],'operation'=>'undo'));inrcy_rm_assert($undo->get_status()===200&&!metadata_exists('post',$id,'rank_math_title')&&!metadata_exists('post',$id,'rank_math_description'),'absence restored');return array('apply'=>200,'undo'=>200);});
inrcy_rm_case('official Rank Math renders the saved native title and description in its actual HTML head',function(){
 $id=wp_insert_post(array('post_type'=>'page','post_status'=>'publish','post_title'=>'Visible heading stays unchanged','post_content'=>'Original body'),true);
 try{$s=INRCY_Rank_Math::read_state($id);$save=inrcy_rm_rest('POST','/inrcy-elementor/v1/rank-math/'.$id,array('revision'=>$s['revision'],'operation'=>'apply','title'=>'Verified native SEO title','description'=>'Verified native description rendered by Rank Math.'));inrcy_rm_assert($save->get_status()===200,'head setup');
  $GLOBALS['wp_query']=new WP_Query(array('page_id'=>$id));$GLOBALS['wp_the_query']=$GLOBALS['wp_query'];$GLOBALS['post']=get_post($id);setup_postdata($GLOBALS['post']);
  // WP-CLI bootstraps an admin context; explicitly load the official front-end
  // controller to exercise its normal wp/head callbacks without an HTTP server.
  if(!rank_math()->frontend){rank_math()->frontend=new \RankMath\Frontend\Frontend();}
  // The disposable installation has no active theme. A normal title-tag theme
  // declares this before wp_loaded; eval-file runs after that setup window.
  $GLOBALS['_wp_theme_features']['title-tag']=array();do_action('wp');
  ob_start();do_action('wp_head');$html=ob_get_clean();
  inrcy_rm_assert(strpos($html,'<title>Verified native SEO title</title>')!==false,'Rank Math title emitted');inrcy_rm_assert(preg_match('/<meta[^>]+name="description"[^>]+content="Verified native description rendered by Rank Math\."/',$html),'Rank Math description emitted');
  return array('title'=>true,'description'=>true,'visibleTitle'=>get_post($id)->post_title);
 }finally{wp_delete_post($id,true);wp_reset_postdata();}
});
foreach($ids as$id)wp_delete_post($id,true);
echo wp_json_encode(array('rankMathVersion'=>RANK_MATH_VERSION,'cases'=>$reports,'failures'=>$failures),JSON_PRETTY_PRINT|JSON_UNESCAPED_UNICODE)."\n";
if($failures)WP_CLI::halt(1);
