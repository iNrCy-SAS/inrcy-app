import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import{createRequire}from'node:module';
import test from 'node:test';
import{pathToFileURL}from'node:url';
const root=process.env.INRCY_UI_TEST_ROOT??path.resolve(import.meta.dirname,'../..'),require=createRequire(path.join(root,'package.json')),ts=require('typescript');
const editionPolicy=await import(pathToFileURL(path.join(root,'lib/dashboardEdition.ts')));
const mediaPlan=await import(pathToFileURL(path.join(root,'lib/aiMediaPlanLimits.ts')));
const dashboard=JSON.parse(fs.readFileSync(path.join(root,'messages/fr-FR/dashboard.json'),'utf8'));
const messages=Object.fromEntries(['dashboard','crm','shell','booster','agent','settings'].map(name=>[name,JSON.parse(fs.readFileSync(path.join(root,`messages/fr-FR/${name}.json`),'utf8'))]));
function fixture(relative,{edition='premium',accountingAccess=false,props={}}={}){
 let cursor=0;const slots=[],ctx={guard:null,allowed:true,closed:0,calls:[],portals:[]};
 const jsx=(type,props,key)=>({type,props:props??{},key});
 const hooks={useEffect(){},useLayoutEffect(){},useId:()=>':stable:',useState(initial){const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return[slots[i],value=>{slots[i]=typeof value==='function'?value(slots[i]):value;}];},useRef(initial){const i=cursor++;return slots[i]??={current:initial};},useCallback:fn=>fn,useMemo:fn=>fn(),lazy:()=> 'lazy-reviews',Suspense:'Suspense'};
 const translate=namespace=>(key,values={})=>{let object=messages;for(const part of namespace.split('.'))object=object?.[part];let value=object?.[key];return typeof value==='string'?value.replace(/\{(\w+)\}/gu,(_m,key)=>String(values[key]??'')):`${namespace}.${key}`;};
 const requestNavigation=async action=>{if(ctx.guard?.shouldBlock){if(!ctx.allowed)return false;await ctx.guard.onConfirmExit();}await action();return true;};
 const localRequire=name=>{
  if(name==='react')return hooks;if(name==='react/jsx-runtime')return{jsx,jsxs:jsx,Fragment:'fragment'};
  if(name==='react-dom')return{createPortal:(children,target)=>jsx('portal',{children,target})};
  if(name==='next-intl')return{useTranslations:translate};
  if(name==='next/navigation')return{useRouter:()=>({prefetch(){},push:href=>ctx.calls.push(['route',href]),replace(){}}),usePathname:()=>'/dashboard',useSearchParams:()=>new URLSearchParams()};
  if(name==='next/dynamic')return{__esModule:true,default:()=> 'dynamic-component'};
  if(name.endsWith('useDashboardI18n'))return{useDashboardI18n:()=>({...dashboard,locale:'fr-FR'})};
  if(name.endsWith('DashboardEditionProvider'))return{useDashboardEdition:()=>edition,useDashboardSubscriptionEdition:()=>edition};
  if(name.endsWith('DashboardViewerAccessProvider'))return{useDashboardViewerAccess:()=>({paidActionsLocked:false,accountingAccess})};
  if(name.endsWith('DashboardAssistantProvider'))return{useDashboardAssistant:()=>({toggleAssistant(){},assistantOpen:false,assistantLabel:'Assistant',assistantBadgeState:null,assistantPending:false})};
  if(name.endsWith('DashboardAssistantTrigger'))return{DashboardAssistantBadge:'assistant-badge'};
  if(name.endsWith('useInrAgentPendingCount'))return{useInrAgentPendingCount:()=>0};
  if(name.endsWith('useDashboardToolOverlayOpen'))return{__esModule:true,default:()=>false};
  if(name.endsWith('useInrAssistantLocalInterface'))return{useInrAssistantLocalInterface(){}};
  if(name.endsWith('useUnsavedExitGuard'))return{useUnsavedExitGuard:options=>{ctx.guard=options;}};
  if(name.endsWith('DashboardUnsavedNavigationProvider'))return{useDashboardUnsavedNavigation:()=>({requestNavigation})};
  if(name==='@/lib/dashboardEdition')return editionPolicy;
  if(name==='@/lib/aiMediaPlanLimits')return mediaPlan;
  if(name==='@/hooks/useDelayedPendingAction')return{useDelayedPendingAction:()=>({pendingKey:null,beginAction:()=>true,completeAction(){},isVisible:()=>false})};
  if(name==='@/lib/inrAgentWorkspaces')return{INR_AGENT_WORKSPACES:Object.fromEntries(['stats','publications','campaigns'].map(key=>[key,{href:`/dashboard/agent/${key}`}]))};
  if(name.endsWith('DashboardToolWarmup'))return{requestDashboardToolWarmup(){}};
  if(name.endsWith('dashboard.scroll'))return{DASHBOARD_GEARBOX_ANCHOR_ID:'gearbox'};
  if(name.endsWith('.css'))return{__esModule:true,default:new Proxy({},{get:(_,key)=>String(key)})};
  if(name.endsWith('DashboardPremiumLockIcon'))return{DashboardPremiumLockIcon:'premium-lock'};
  return{__esModule:true,default:name};
 };
 const source=fs.readFileSync(path.join(root,relative),'utf8'),code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,loaded={exports:{}};
 new Function('require','module','exports',code)(localRequire,loaded,loaded.exports);
 const expand=node=>Array.isArray(node)?node.filter(v=>v!=null&&typeof v!=='boolean').map(expand):node&&typeof node==='object'&&'type'in node?typeof node.type==='function'?expand(node.type(node.props)):{...node,props:{...node.props,children:expand(node.props.children)}}:node;
 const render=()=>{cursor=0;return expand(loaded.exports.default({goToModule:href=>ctx.calls.push(['route',href]),openPanel:name=>ctx.calls.push(['panel',name]),onNavigateCta:href=>ctx.calls.push(['cta',href]),setUserMenuOpen:value=>ctx.calls.push(['userMenu',value]),setNotificationMenuOpen:value=>ctx.calls.push(['notifications',value]),onClose:()=>{ctx.closed++;},...props}));};
 return{ctx,render};
}
function nodes(tree,parents=[]){return Array.isArray(tree)?tree.flatMap(node=>nodes(node,parents)):tree&&typeof tree==='object'&&'type'in tree?[{node:tree,parents},...nodes(tree.props.children,[...parents,tree])]:[];}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
for(const edition of['basic','standard','premium'])for(const accountingAccess of [false,true])test(`${edition}: Contacts, Google reviews and accounting access ${accountingAccess}`,()=>{
 const view=fixture('app/dashboard/_components/DashboardTopbar.tsx',{edition,accountingAccess}),list=nodes(view.render()).map(v=>v.node),contacts=list.find(n=>n.props['data-testid']==='dashboard-contacts-open'),reviews=list.find(n=>n.props['data-testid']==='dashboard-google-reviews-open'),cash=list.find(n=>n.props['data-dashboard-action']==='cash');
 assert.ok(contacts);assert.ok(reviews);assert.equal(Boolean(cash),accountingAccess);if(cash)assert.ok(list.indexOf(reviews)<list.indexOf(cash));
 contacts.props.onClick();reviews.props.onClick();assert.deepEqual(view.ctx.calls.filter(v=>v[0]==='cta'),[['cta','/dashboard/crm'],['cta','/dashboard?googleReviews=1&googleReviewsFrom=dashboard']]);
});
test('notification host is between helper and refresh in the generator row',()=>{
 const list=nodes(fixture('app/dashboard/_components/DashboardGeneratorHub.tsx').render()).map(v=>v.node),host=list.find(n=>n.props['data-dashboard-notifications-host']==='true'),buttons=list.filter(n=>n.type==='button');
 assert.ok(host);assert.equal(buttons.length,2);assert.ok(list.indexOf(buttons[0])<list.indexOf(host));assert.ok(list.indexOf(host)<list.indexOf(buttons[1]));
});
for (const edition of ['basic', 'standard', 'premium']) {
 for (const allowed of [false, true]) test(edition + ': Sites routes only server-approved accounts to the workspace, allowed=' + allowed, () => {
  let opened = 0;
  const props = allowed ? { onOpenSites() { opened++; } } : {};
  const view = fixture('app/dashboard/_components/DashboardModulesCard.tsx', {edition, props});
  const list = nodes(view.render());
  const premium = list.find(v => v.node.type === 'fieldset' && v.node.props['data-dashboard-premium-tools'] === 'true');
  const cards = nodes(premium.node).filter(v => v.node.type === 'article');
  assert.deepEqual(cards.map(v => v.node.key), ['/dashboard/ads', '/dashboard?action=campaigns', '/dashboard/agenda', '/dashboard/sites']);
  const siteCard = nodes(cards.at(-1).node);
  const button = siteCard.find(v => v.node.props['data-testid'] === 'dashboard-sites-open').node;
  assert.equal(siteCard.some(v => v.node.props.children === dashboard.signatureTools.comingSoon), false);
  const info = siteCard.find(v => v.node.props['data-inrcy-tooltip-toggle'] === '').node;
  assert.equal(info.props['data-inrcy-tooltip-title'], dashboard.siteWorkspace.cardBetaTitle);
  assert.equal(info.props['data-inrcy-tooltip-description'], dashboard.siteWorkspace.cardBetaDescription);
  assert.equal(info.props['data-dashboard-prefetch'], undefined);
  assert.equal(button.props.disabled, !allowed);
  assert.equal(button.props['aria-label'], 'Ouvrir — Site Web');
  assert.equal(button.props['data-dashboard-prefetch'], undefined);
  assert.ok(!premium.node.props.disabled);
  if (allowed) button.props.onClick();
  else assert.equal(button.props.onClick, undefined);
  assert.equal(opened, allowed ? 1 : 0);
  assert.deepEqual(view.ctx.calls, []);
  const badge = list.find(v => v.node.props['data-studio-edition'] === edition).node;
  const label = {basic: 'Basique', standard: 'Standard', premium: 'Premium'}[edition];
  assert.equal(badge.props.title,'iNr’Studio — '+label);
  assert.equal(badge.props['aria-label'],badge.props.title);
  if (edition === 'basic' || edition === 'standard') for (const card of cards.slice(0, 3)) {
   assert.equal(nodes(card.node).find(v => v.node.type === 'button' && v.node.props.className === 'toolButton').node.props.disabled, true);
  }
 });
}
test('direct review overlay uses real empty/loading inputs and local Suspense without channel settings',()=>{
 const view=fixture('app/dashboard/_components/DashboardGoogleReviewsOverlay.tsx',{props:{gmb:{gmbConfigured:true,gmbLocationName:'locations/a',gmbLocationLabel:'Atelier'}}}),list=nodes(view.render()),review=list.find(v=>v.node.type==='lazy-reviews');
 assert.ok(review.parents.some(n=>n.type==='Suspense'));assert.deepEqual(review.node.props.reviews,[]);assert.equal(review.node.props.reviewsReady,false);assert.equal(review.node.props.reviewsError,null);assert.equal(review.node.props.gmbReady,true);assert.equal(review.node.props.locationName,'locations/a');assert.equal(list.some(v=>String(v.node.type).includes('DashboardChannelWorkspace')),false);
});
test('cancelled dirty exit keeps the review mounted; accepted exit closes once',async()=>{
 const view=fixture('app/dashboard/_components/DashboardGoogleReviewsOverlay.tsx',{props:{gmb:{gmbConfigured:true,gmbLocationName:'locations/a'}}});
 const current=()=>nodes(view.render());current().find(v=>v.node.type==='lazy-reviews').node.props.onDirtyChange(true);
 const dialog=current()[0].node;assert.equal(view.ctx.guard.shouldBlock,true);view.ctx.allowed=false;dialog.props.onClose();await tick();assert.equal(view.ctx.closed,0);assert.equal(current().some(v=>v.node.type==='lazy-reviews'),true);
 view.ctx.allowed=true;current()[0].node.props.onClose();await tick();assert.equal(view.ctx.closed,1);
});
test('mobile offers the direct Google reviews entry for every edition without a global Sites link',async()=>{
 const model=await import(pathToFileURL(path.join(root,'app/dashboard/_components/dashboardMobileMenuModel.ts')));
 for(const edition of['basic','standard','premium']){const tools=model.getDashboardMobileMenu(edition).flatMap(group=>group.tools);assert.equal(tools.find(tool=>tool.id==='reputation')?.href,'/dashboard?googleReviews=1&googleReviewsFrom=dashboard');assert.equal(tools.some(tool=>tool.href==='/dashboard/sites'),false);}
});
test('the Contacts page heading uses its translated name', () => {
 const heading = nodes(fixture('app/dashboard/crm/_components/CRMHeader.tsx').render()).find(value => value.node.type === 'h1');
 assert.equal(heading.node.props.children, messages.crm.contacts_b0dd615c);
});
test('direct review URL leaves the old Google channel URL intact and removes only its own query flags',()=>{
 const source=ts.createSourceFile('DashboardClient.tsx',fs.readFileSync(path.join(root,'app/dashboard/DashboardClient.tsx'),'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX),expressions={};let key;
 const visit=node=>{if(ts.isVariableDeclaration(node)&&['directGoogleReviews','closeDirectGoogleReviews'].includes(node.name.getText(source)))expressions[node.name.getText(source)]=node.initializer.getText(source);if(ts.isJsxSelfClosingElement(node)&&node.tagName.getText(source)==='DashboardGoogleReviewsOverlay')key=node.attributes.properties.find(value=>ts.isJsxAttribute(value)&&value.name.getText(source)==='key').initializer.expression.getText(source);ts.forEachChild(node,visit);};visit(source);
 const make=new Function('searchParams','router',`return {visible:(${expressions.directGoogleReviews}),close:(${expressions.closeDirectGoogleReviews})};`),routes=[];
 assert.equal(make(new URLSearchParams('panel=gmb&googleReviews=1'),{}).visible,false);const view=make(new URLSearchParams('googleReviews=1&googleReviewsFrom=dashboard&keep=1'),{replace:href=>routes.push(href)});assert.equal(view.visible,true);view.close();assert.deepEqual(routes,['/dashboard?keep=1']);
 const makeKey=new Function('activeAccountId','gmbPanelProps',`return ${key};`);assert.notEqual(makeKey('a',{gmbLocationName:'x'}),makeKey('b',{gmbLocationName:'x'}));assert.notEqual(makeKey('a',{gmbLocationName:'x'}),makeKey('a',{gmbLocationName:'y'}));
});
