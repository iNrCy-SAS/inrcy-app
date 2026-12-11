import {project,input} from './static-renderer.fixture.mjs';
export const DIRECTIONS={
 editorial:{concept:'editorial',hero:'editorial',typography:'serif-sans',spacing:'airy',grid:'asymmetric',rhythm:'alternating',imageFrame:'square',imagePosition:'center',detail:'line',layouts:['statement','split','steps','inset']},
 immersive:{concept:'immersive',hero:'fullbleed',typography:'modern-sans',spacing:'balanced',grid:'even',rhythm:'consistent',imageFrame:'soft',imagePosition:'center',detail:'minimal',layouts:['split','cards','statement','inset']},
 graphic:{concept:'graphic',hero:'split',typography:'architectural',spacing:'compact',grid:'stacked',rhythm:'progressive',imageFrame:'square',imagePosition:'center',detail:'outline',layouts:['split','statement','steps','inset']},
};
/** Local fictional display brief. No client data, production draft, provider call or paid media. */
export function artisticProject(direction='editorial',{media=true}={}){
 const p=project({design:'studio',media});p.title='Ligne & Jardin';p.tagline='Imaginer un extérieur qui prolonge votre manière de vivre.';p.contact={email:'contact@example.test',phone:null};
 p.palette={background:'#f4f1e8',surface:'#e9e7de',text:'#222c29',accent:'#3e574c'};
 const content=[
  {type:'hero',title:'Un regard neuf sur vos espaces extérieurs',body:'Une terrasse, un jardin, un lieu à faire évoluer. Nous vous aidons à mettre vos envies en perspective et à imaginer un ensemble cohérent, en accord avec votre quotidien.',items:[],cta:{label:'Parlons de votre espace',action:'contact'}},
  {type:'services',title:'De l’envie à une intention claire',body:'L’aménagement commence par les bons choix : l’usage des espaces, la place du végétal, les matières et les points de vue. Notre conseil donne une direction à votre projet.',items:['Lire l’espace et ses possibilités','Accorder les matières et le végétal','Dessiner les usages du quotidien'],cta:null},
  {type:'story',title:'Prendre le temps de voir autrement',body:'Que souhaitez-vous préserver ? Quels moments aimeriez-vous vivre dehors ? Quelles ambiances vous ressemblent ? Ces questions ouvrent la conversation et vous aident à préciser votre projet.',items:['Vos usages, au fil des saisons','L’équilibre entre ouverture et intimité','La continuité avec votre intérieur'],cta:null},
  {type:'cta',title:'Votre prochain chapitre commence dehors',body:'Présentez-nous votre espace et ce que vous souhaitez y vivre. Nous pourrons échanger sur vos envies et sur la manière de préparer votre projet.',items:[],cta:{label:'Échanger sur mon projet',action:'contact'}},
 ];
 p.pages=p.pages.map(page=>({...page,title:page.id==='home'?'Dehors, une autre façon d’habiter.':page.title,sections:structuredClone(content)}));
 const {layouts,...choice}=DIRECTIONS[direction];p.artDirection={version:1,...choice,sections:p.pages.map(page=>({pageId:page.id,layouts:[...layouts]}))};
 if(p.visuals){p.visuals.hero.alt='Illustration locale d’une maison ouverte sur une terrasse au crépuscule';p.visuals.hero.width=545;p.visuals.hero.height=240;p.visuals.gallery=[];}
 delete p.video;return p;
}
export function artisticInput(direction,options){return input({project:artisticProject(direction,options)});}
