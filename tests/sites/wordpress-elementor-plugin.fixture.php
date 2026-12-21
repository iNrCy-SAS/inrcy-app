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
    function get_url_params(){return array('id'=>$this->id);}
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
function widget($id, $type, $settings, $children = array()) {
    return (object) array('id' => $id, 'elType' => 'widget', 'widgetType' => $type, 'settings' => (object) $settings, 'elements' => $children);
}
function raw_widgets($widgets) { return json_encode($widgets, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT); }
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
    } elseif ($scenario === 'repeaters') {
        $list = widget('list1', 'icon-list', array('icon_list' => array(
            array('_id' => 'rowA', 'text' => 'Même nom', 'link' => array('url' => '/a')),
            array('_id' => 'rowB', 'text' => 'Même nom', 'link' => array('url' => 'https://example.test/été?i=1&j=2'), 'selected_icon' => array('value' => 'fas fa-home')),
        )));
        $faq = widget('faq', 'accordion', array('tabs' => array(array(
            '_id' => 'rowA', 'tab_title' => 'Une question ?', 'tab_content' => '<p> &nbsp; Voir <a href="/abc">notre offre</a><!--b--> ! </p>',
        ))));
        $raw = raw_widgets(array($list, $faq)); reset_fixture($raw);
        $state = INRCY_Elementor::read_state(12);
        check($state['items'][1] === array('key' => 'list1:text__rowB:0', 'text' => 'Même nom', 'widgetType' => 'icon-list', 'row' => 2), 'stable ID and ordinal');
        check($state['items'][4] === array('key' => 'faq:tab_content__rowA:1', 'text' => 'notre offre', 'widgetType' => 'accordion', 'row' => 1), 'each rich segment has an identity');
        $changes = array(
            array('key' => 'list1:text__rowB:0', 'text' => 'Deuxième'),
            array('key' => 'faq:tab_content__rowA:1', 'text' => 'nos services'),
            array('key' => 'faq:tab_content__rowA:0', 'text' => 'Explorer'),
        );
        $update = new FakeRequest(array('revision' => $state['revision'], 'changes' => $changes));
        check(INRCY_Elementor::update($update, 'page') === array('id' => 12, 'ok' => true), 'multi-row update');
        $list->settings->icon_list[1]['text'] = 'Deuxième';
        $faq->settings->tabs[0]['tab_content'] = '<p> &nbsp; Explorer <a href="/abc">nos services</a><!--b--> ! </p>';
        check($wpdb->state['meta_value'] === raw_widgets(array($list, $faq)), 'byte-preserving exact row and direct HTML update');
        code(INRCY_Elementor::update($update, 'page'), 'conflict', 409);
        check(count($wpdb->writes) === 1, 'stale resubmission refused');
        $list->settings->icon_list = array_reverse($list->settings->icon_list);
        reset_fixture(raw_widgets(array($list, $faq)));
        $state = INRCY_Elementor::read_state(12);
        check($state['items'][0]['key'] === 'list1:text__rowB:0' && $state['items'][0]['row'] === 1, 'only ordinal changes on reorder');
        code(INRCY_Elementor::update($update, 'page'), 'conflict', 409);
        code(change('list1:text__0:0', 'Index'), 'unsupported_change', 422);
        $wpdb->race = static function ($db) { $db->state['meta_value'] = str_replace('rowB', 'newId', $db->state['meta_value']); };
        code(change('list1:text__rowB:0', 'Autre nom'), 'conflict', 409);
        check(count($wpdb->writes) === 0, 'row changes conflict before and during the atomic write');
    } elseif ($scenario === 'catalogue') {
        $widgets = array(
            widget('tabs', 'tabs', array('tabs' => array(array('_id' => 'a', 'tab_title' => 'Titre', 'tab_content' => 'Texte')))),
            widget('toggle', 'toggle', array('tabs' => array(array('_id' => 'b', 'tab_title' => 'FAQ', 'tab_content' => 'Réponse')))),
            widget('outer', 'nested-accordion', array('items' => array(array('_id' => 'c', 'item_title' => 'Item', 'element_css_id' => 'keep'))),
                array(widget('inner', 'nested-tabs', array('tabs' => array(array('_id' => 'd', 'tab_title' => 'Onglet', 'tab_content' => 'Non utilisé'))),
                    array(widget('txt', 'text-editor', array('editor' => '<p>Contenu enfant</p>')))))),
            widget('testi', 'testimonial-carousel', array('slides' => array(array('_id' => 'e', 'content' => 'Avis', 'name' => 'Cliente', 'title' => 'Architecte', 'image' => 'private.jpg')))),
            widget('reviews', 'reviews', array('slides' => array(array('_id' => 'f', 'name' => 'Client', 'rating' => '4.9', 'content' => 'Témoignage')))),
            widget('slides', 'slides', array('slides' => array(array('_id' => 'g', 'heading' => 'Diapo', 'description' => 'Résumé', 'button_text' => 'Voir', 'link' => array('url' => '/voir'))))),
            widget('prices', 'price-list', array('price_list' => array(array('_id' => 'i', 'title' => 'Prestation', 'description' => 'Détails', 'price' => '24,90 €', 'link' => '/prix')))),
            widget('table', 'price-table', array('heading' => 'Formule', 'sub_heading' => 'Professionnelle', 'button_text' => 'Réserver', 'footer_additional_info' => 'Sur demande',
                'price' => '200', 'period' => 'mois', 'currency_symbol' => 'eur', 'features_list' => array(array('_id' => 'j', 'item_text' => 'Suivi inclus', 'icon' => 'fas fa-check')))),
            widget('photo', 'image', array('caption_source' => 'custom', 'caption' => 'Légende', 'image' => array('id' => '741', 'url' => '/photo'))),
            widget('line', 'divider', array('look' => 'line_text', 'text' => 'Rubrique')),
            widget('progress', 'progress', array('title' => 'Progrès', 'inner_text' => 'En cours', 'percent' => array('size' => 50))),
            widget('stars', 'star-rating', array('title' => 'Satisfaction', 'rating' => '4.5')),
        );
        reset_fixture(raw_widgets($widgets)); $state = INRCY_Elementor::read_state(12);
        check(array_column($state['items'], 'key') === array(
            'tabs:tab_title__a:0', 'tabs:tab_content__a:0', 'toggle:tab_title__b:0', 'toggle:tab_content__b:0',
            'outer:item_title__c:0', 'inner:tab_title__d:0', 'txt:editor:0', 'testi:content__e:0', 'testi:name__e:0', 'testi:title__e:0',
            'reviews:content__f:0', 'reviews:name__f:0', 'slides:heading__g:0', 'slides:description__g:0', 'slides:button_text__g:0',
            'prices:title__i:0', 'prices:description__i:0', 'table:heading:0', 'table:sub_heading:0', 'table:button_text:0',
            'table:footer_additional_info:0', 'table:item_text__j:0', 'photo:caption:0', 'line:text:0', 'progress:title:0', 'progress:inner_text:0', 'stars:title:0',
        ), 'exact static control list including child content');
        foreach (array('prices:price__i:0', 'prices:link__i:0', 'prices:_id__i:0', 'table:price:0', 'table:period:0', 'slides:link__g:0',
            'outer:element_css_id__c:0', 'inner:tab_content__d:0', 'testi:image__e:0', 'reviews:rating__f:0', 'stars:rating:0') as $key) {
            code(change($key, 'Interdit'), 'unsupported_change', 422);
        }
        check(count($wpdb->writes) === 0, 'no partial updates to protected controls');
        $changes = array(array('key' => 'table:item_text__j:0', 'text' => 'Suivi mensuel'), array('key' => 'prices:title__i:0', 'text' => 'Diagnostic'),
            array('key' => 'testi:content__e:0', 'text' => 'Précision'), array('key' => 'txt:editor:0', 'text' => 'Contenu corrigé'));
        check(INRCY_Elementor::update(new FakeRequest(array('revision' => $state['revision'], 'changes' => $changes)), 'page') === array('id' => 12, 'ok' => true), 'different widget types accepted in one write');
        $widgets[7]->settings->features_list[0]['item_text'] = 'Suivi mensuel';
        $widgets[6]->settings->price_list[0]['title'] = 'Diagnostic';
        $widgets[3]->settings->slides[0]['content'] = 'Précision';
        $widgets[2]->elements[0]->elements[0]->settings->editor = '<p>Contenu corrigé</p>';
        check($wpdb->state['meta_value'] === raw_widgets($widgets), 'all prices, media, links, IDs and other values unchanged');
    } elseif ($scenario === 'protected') {
        $mixed = widget('mixed', 'icon-list', array('icon_list' => array(
            array('_id' => 'dup', 'text' => 'A'), array('_id' => 'dup', 'text' => 'B'), array('_id' => 'dup', 'text' => 'C'),
            array('text' => 'Absence'), array('_id' => 'x:y', 'text' => 'Illégal'), array('_id' => 'a', 'text' => 'Dynamique', '__dynamic__' => array('text' => '[tag]')),
            array('_id' => 'b', 'text' => 'Global', '__globals__' => array('text' => 'globals')), array('_id' => 'c', 'text' => '&#91;shortcode&#93;'),
            array('_id' => 'd', 'text' => '{{variable}}'), array('_id' => 'e', 'text' => 'Protégé', '_elementor_lock' => true),
            array('_id' => 'f', 'text' => array('$$type' => 'dynamic', 'value' => 'variable')), array('_id' => 'ok', 'text' => 'Statique'),
        )));
        $locked = widget('locked', 'nested-tabs', array('tabs' => array(array('_id' => 'one', 'tab_title' => 'Verrouillé'))),
            array(widget('child', 'heading', array('title' => 'Verrouillé aussi'))));
        $locked->isLocked = true;
        $list = array(array('_id' => 'c', 'tab_title' => 'À conserver', 'tab_content' => 'À conserver'));
        $widgets = array($mixed, $locked,
            widget('whole', 'tabs', array('tabs' => $list, '__dynamic__' => array('tabs' => 'repeater'))),
            widget('inherited', 'tabs', array('tabs' => $list, '__globals__' => array('tabs.0.tab_title' => 'global'))),
            widget('archive', 'loop-grid', array(), array(widget('child2', 'heading', array('title' => 'Modèle externe')))),
            widget('hidden', 'divider', array('look' => 'line_icon', 'text' => 'Ignoré')),
            widget('image', 'image', array('caption_source' => 'attachment', 'caption' => 'Ignoré')),
            widget('unverified', 'unknown', array('title' => 'Ignoré', 'tabs' => $list)),
        );
        reset_fixture(raw_widgets($widgets)); $s = INRCY_Elementor::read_state(12);
        check($s['items'] === array(array('key' => 'mixed:text__ok:0', 'text' => 'Statique', 'widgetType' => 'icon-list', 'row' => 12)), 'only safe sibling offered');
        $bad = array(array('key' => 'mixed:text__ok:0', 'text' => 'Ne pas appliquer'), array('key' => 'mixed:text__a:0', 'text' => 'Dynamique'));
        code(INRCY_Elementor::update(new FakeRequest(array('revision' => $s['revision'], 'changes' => $bad)), 'page'), 'unsupported_change', 422);
        check(!$wpdb->writes, 'whole batch denied');
        reset_fixture('[{"id":"one","elType":"widget","widgetType":"icon-list","settings":{"icon_list":[{"_id":"a","text":"old","text":"last"}]}}]');
        code(change('one:text__a:0', 'Nouveau'), 'ambiguous_data', 422);
        check(!$wpdb->writes, 'duplicate JSON member refused');
    } elseif ($scenario === 'inline') {
        $title = ' Pourquoi choisir un Paysagiste de confiance à <span class="ville">Bruay-sur-l’Escaut</span> pour votre jardin ? ';
        $head = widget('title', 'heading', array('header_size' => 'h2', 'title' => $title, 'link' => array('url' => '/contact')));
        reset_fixture(raw_widgets(array($head))); $s = INRCY_Elementor::read_state(12);
        $keys = array('title:title:0', 'title:title:1', 'title:title:2');
        check(array_column($s['items'], 'key') === $keys && array_column($s['items'], 'text') === array(
            'Pourquoi choisir un Paysagiste de confiance à', 'Bruay-sur-l’Escaut', 'pour votre jardin ?'), 'three heading segments');
        $changes = array(array('key' => $keys[0], 'text' => 'Pourquoi choisir un maçon à'), array('key' => $keys[2], 'text' => 'pour vos travaux ?'));
        check(INRCY_Elementor::update(new FakeRequest(array('revision' => $s['revision'], 'changes' => $changes)), 'page') === array('id' => 12, 'ok' => true), 'edit around the city');
        $head->settings->title = ' Pourquoi choisir un maçon à <span class="ville">Bruay-sur-l’Escaut</span> pour vos travaux ? ';
        $next = INRCY_Elementor::read_state(12);
        check($wpdb->state['meta_value'] === raw_widgets(array($head)) && array_column($next['items'], 'key') === $keys
            && $next['items'][1] === $s['items'][1] && $next['revision'] !== $s['revision'], 'city, inline markup and H2 retained after save');
    } else {throw new Exception('Unknown test scenario');}
    echo json_encode(array('ok'=>true,'scenario'=>$scenario));
}catch(Throwable $error){fwrite(STDERR,$scenario.': '.$error->getMessage()."\n");exit(1);}
