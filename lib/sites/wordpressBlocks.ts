// Changes are described by intent. The server rebuilds the exact result from
// its own source map on proposal, apply and restore. Never accept HTML as input.
export type ColorNode = {insert:number; classes?:[number,number]; style?:[number,number]; delimiterEnd?:number};
export type BlockMap = {
  blocks:{start:number;end:number;name:string;parent:number|null;format:"html"|"wp";lastEditable?:boolean;colorNode?:ColorNode}[];
  media:{start:number;end:number;src:string;alt:string;srcStart:number;srcEnd:number;altStart?:number;altEnd?:number;
    sourceLocked?:boolean;replacement?:{start:number;end:number;sizeSlug?:string;linkDestination?:"none"}}[];
  links:{start:number;end:number;href:string;hrefStart:number;hrefEnd:number}[];
};
export type BlockItem = BlockMap["blocks"][number];
export type BlockOperation =
  | {kind:"up"|"down"|"remove";start:number}
  | {kind:"link";start:number;url:string}
  | {kind:"color";start:number;target:"text"|"background";color:string}
  | {kind:"image";start:number;url:string;text:string}
  | {kind:"add";start:number;type:"paragraph"|"heading"|"button"|"image";text:string;url:string};
export type BlockProof = {operation:BlockOperation;reverse:boolean};

function validUrl(url:unknown, image=false) {
  if(typeof url!=="string" || !url || url.length>2048 || /[\s\p{C}<>"'\\\[\]]/u.test(url)) return false;
  if (!image && /^(?:#.*|mailto:[^@?&#]+@[^@?&#]+(?:\?[^#]*)?|tel:\+?[0-9][0-9().-]*(?:;ext=\d+)?)$/iu.test(url)) return true;
  if (/^\/(?!\/)/u.test(url)) return true;
  try {
    const parsed=new URL(url);
    return /^https:\/\//iu.test(url) && parsed.protocol==="https:" && !parsed.username && !parsed.password;
  } catch { return false; }
}

export function isBlockOperation(input:unknown):input is BlockOperation {
  if (!input || typeof input!=="object" || Array.isArray(input)) return false;
  const data = input as Record<string,unknown>;
  if (!Number.isSafeInteger(data.start) || Number(data.start)<(data.kind==="add"?-1:0) || Number(data.start)>262144) return false;
  const size=Object.keys(data).length;
  if (data.kind==="up" || data.kind==="down" || data.kind==="remove") return size===2;
  if (data.kind==="link") return size===3 && validUrl(data.url);
  if (data.kind==="color") return size===4 && (data.target==="text" || data.target==="background")
    && typeof data.color==="string" && /^#[\da-f]{6}$/iu.test(data.color);
  if (typeof data.text!=="string" || data.text.length>4000 || /[\p{Cc}\[\]]/u.test(data.text)) return false;
  if (data.kind==="image") return size===4 && typeof data.url==="string" && data.url.length<=2048;
  if (data.kind!=="add" || size!==5) return false;
  if (data.type==="image") return validUrl(data.url,true);
  return !!data.text.trim() && (data.type==="button" ? validUrl(data.url) : (data.type==="heading" || data.type==="paragraph") && data.url==="");
}
const escape = (value:string)=>value.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
const splice = (raw:string,start:number,end:number,value:string)=>raw.slice(0,start)+value+raw.slice(end);

type ColorTarget = "text" | "background";
const record = (value:unknown):value is Record<string,unknown>=>!!value && typeof value==="object" && !Array.isArray(value);
function colorStyle(style:string,target:ColorTarget,color:string) {
  const key=target==="text"?"color":"background-color";
  // Only process a flat declaration list. Never rewrite a CSS string, comment,
  // shorthand background, escaped property, gradient or another selector.
  if (/[<>{}&"'\\]|\/\*|\*\/|url\s*\(/iu.test(style)) return;
  const parts=style.split(";");
  let found=false;
  for (const [index,part] of parts.entries()) {
    if (!part.trim()) continue;
    const declaration=/^(\s*([\w-]+)\s*:\s*)([\s\S]*?)(\s*)$/u.exec(part);
    if (!declaration) return;
    const prop=declaration[2].toLowerCase();
    if (target==="background" && ["background","background-image","background-clip"].includes(prop)) return;
    if (prop!==key) continue;
    if (found || declaration[3].includes("!")) return;
    found=true;
    parts[index]=declaration[1]+color+declaration[4];
  }
  if (found) return parts.join(";");
  return style+(style.trim() && !style.trimEnd().endsWith(";")?";":"")+key+":"+color;
}

// Keep the native Gutenberg comment, class and CSS declaration in agreement.
// In core/button color belongs to the inner link, never its wrapping div.
function coloredSource(raw:string,block:BlockItem,target:ColorTarget,color:string) {
  const node=block.colorNode;
  if (!node || (target!=="text" && target!=="background")) return;
  const style=node.style ? raw.slice(...node.style) : "";
  const nextStyle=colorStyle(style,target,color);
  if (nextStyle===undefined) return;
  let extra="";
  const edits:{start:number;end:number;value:string}[]=[];
  if (block.format==="wp") {
    if (!node.delimiterEnd) return;
    const delimiter=raw.slice(block.start,node.delimiterEnd);
    const match=/^<!--\s*wp:(heading|paragraph|button)(?:\s+(\{[\s\S]*\}))?\s*-->$/u.exec(delimiter);
    if (!match || match[1]!==block.name) return;
    const attrs:unknown=match[2]?JSON.parse(match[2]):{};
    if (!record(attrs) || attrs.lock || attrs.templateLock || record(attrs.metadata) && attrs.metadata.bindings) return;
    const styles=attrs.style===undefined?{}:attrs.style;
    if (!record(styles)) return;
    const colors=styles.color===undefined?{}:styles.color;
    if (!record(colors) || target==="background" && (attrs.gradient || colors.gradient || styles.background)) return;
    const key=target==="text"?"textColor":"backgroundColor";
    const preset=attrs[key], flag=target==="text"?"has-text-color":"has-background";
    const classes=node.classes ? raw.slice(...node.classes).split(/\s+/u).filter(Boolean) : [];
    if (preset!==undefined) {
      if (typeof preset!=="string" || !/^[a-z0-9][a-z0-9-]*$/u.test(preset) || colors[target]!==undefined) return;
      const palette="has-"+preset+(target==="text"?"-color":"-background-color");
      if (!classes.includes(palette) || palette===flag || classes.indexOf(palette)!==classes.lastIndexOf(palette)) return;
      classes.splice(classes.indexOf(palette),1);
      delete attrs[key];
    }
    if (classes.includes(flag)!==(preset!==undefined || colors[target]!==undefined)) return;
    if (!classes.includes(flag)) {
      const before=classes.findIndex(c=>c==="wp-element-button" || c==="has-link-color" || target==="text" && c==="has-background");
      classes.splice(before<0?classes.length:before,0,flag);
    }
    const classValue=classes.join(" ");
    if (node.classes) edits.push({start:node.classes[0],end:node.classes[1],value:classValue});
    else extra+=' class="'+classValue+'"';
    attrs.style={...styles,color:{...colors,[target]:color}};
    const serialized=JSON.stringify(attrs).replaceAll("\\\\","\\u005c").replaceAll("--","\\u002d\\u002d")
      .replaceAll("<","\\u003c").replaceAll(">","\\u003e").replaceAll("&","\\u0026").replaceAll('\\"',"\\u0022");
    edits.push({start:block.start,end:node.delimiterEnd,value:"<!-- wp:"+block.name+" "+serialized+" -->"});
  }
  if (node.style) edits.push({start:node.style[0],end:node.style[1],value:nextStyle});
  else extra+=' style="'+nextStyle+'"';
  if (extra) edits.push({start:node.insert,end:node.insert,value:extra});
  return edits.sort((a,b)=>b.start-a.start).reduce((s,e)=>splice(s,e.start,e.end,e.value),raw);
}

export function canColorBlock(raw:string,block:BlockItem,target:ColorTarget):boolean {
  try {return coloredSource(raw,block,target,"#000000")!==undefined;}
  catch {return false;}
}

function insertMarkup(op:Extract<BlockOperation,{kind:"add"}>,wp:boolean) {
  const text=escape(op.text.trim()), url=escape(op.url);
  const wrap=(block:string,html:string)=>wp ? "<!-- wp:"+block+" -->\n"+html+"\n<!-- /wp:"+block+" -->" : html;
  switch(op.type) {
    case "heading":return wrap("heading",'<h2 class="wp-block-heading">'+text+"</h2>");
    case "paragraph":return wrap("paragraph","<p>"+text+"</p>");
    case "button":return wrap("buttons",'<div class="wp-block-buttons">'+wrap("button",'<div class="wp-block-button"><a class="wp-block-button__link wp-element-button" href="'+url+'">'+text+"</a></div>")+"</div>");
    case "image":return wrap("image",'<figure class="wp-block-image"><img src="'+url+'" alt="'+text+'"/></figure>');
  }
}

export function adjacentBlock(raw:string,map:BlockMap,block:BlockItem,direction:"up"|"down") {
  const siblings=map.blocks.filter(b=>b.parent===block.parent && b.format===block.format).sort((a,b)=>a.start-b.start);
  const index=siblings.findIndex(b=>b.start===block.start);
  const next=siblings[index+(direction==="up"?-1:1)];
  if (!next || index<0 || (["li","list-item","column","button"].includes(next.name) || ["li","list-item","column","button"].includes(block.name)) && next.name!==block.name) return;
  const [a,b]=direction==="up"?[next,block]:[block,next];
  if(a.end<=b.start && !raw.slice(a.end,b.start).trim()) return next;
}

export function canReplaceSource(raw:string,img:BlockMap["media"][number]) {
  if (img.replacement) return true;
  if (img.sourceLocked) return false;
  const tag=raw.slice(img.start,img.end);
  return !/\b(?:wp-image-\d+|srcset|sizes|data-(?:lazy-)?src(?:set)?|data-(?:attachment-)?id)\b/iu.test(tag);
}

export function changeBlock(raw:string,map:BlockMap,wp:boolean,op:BlockOperation):string {
  const refuse=():never=>{throw new Error("WP_CONTENT_MARKUP_CHANGE_REFUSED");};
  if (!isBlockOperation(op)) return refuse();
  if (op.kind==="link") {
    const link=map.links.find(l=>l.start===op.start);
    if (!link) return refuse();
    return splice(raw,link.hrefStart,link.hrefEnd,escape(op.url));
  }
  if (op.kind==="image") {
    const img=map.media.find(i=>i.start===op.start);
    if (!img) return refuse();
    const edits:{start:number;end:number;value:string}[]=[];
    if (img.src!==op.url) {
      if (!validUrl(op.url,true) || !canReplaceSource(raw,img)) return refuse();
      if (img.replacement) {
        // An external image must not retain an attachment ID or responsive
        // candidates from the previous asset. The parser proved that this
        // complete core/image has no caption, link or custom content to lose.
        const {start,end,sizeSlug,linkDestination}=img.replacement;
        const attrs=sizeSlug || linkDestination ? " "+JSON.stringify({sizeSlug,linkDestination}) : "";
        const size=sizeSlug ? " size-"+sizeSlug : "";
        const html='<!-- wp:image'+attrs+' -->\n<figure class="wp-block-image'+size+'"><img src="'+escape(op.url)+'" alt="'+escape(op.text)+'"/></figure>\n<!-- /wp:image -->';
        return splice(raw,start,end,html);
      }
      edits.push({start:img.srcStart,end:img.srcEnd,value:escape(op.url)});
    }
    if(img.alt!==op.text || img.altStart===undefined) {
      if (img.altStart!==undefined && img.altEnd!==undefined) edits.push({start:img.altStart,end:img.altEnd,value:escape(op.text)});
      else edits.push({start:img.start+4,end:img.start+4,value:' alt="'+escape(op.text)+'"'});
    }
    return edits.sort((a,b)=>b.start-a.start).reduce((s,e)=>splice(s,e.start,e.end,e.value),raw);
  }
  const block=map.blocks.find(b=>b.start===op.start);
  if(op.kind==="add") {
    if (op.start!==-1 && (!block || ["list-item","li","button","column"].includes(block.name))) return refuse();
    const pos=block?.end ?? raw.trimEnd().length;
    return splice(raw,pos,pos,(pos?"\n\n":"")+insertMarkup(op,block ? block.format==="wp" : wp));
  }
  if (!block) return refuse();
  if (op.kind==="color") {
    try {return coloredSource(raw,block,op.target,op.color) ?? refuse();}
    catch {return refuse();}
  }
  if (op.kind==="remove") {
    const result=splice(raw,block.start,block.end,"");
    if (!result.trim() || block.lastEditable || !map.blocks.some(b=>b.parent===block.parent && b.start!==block.start && b.format===block.format)
      || wp && !/<!--\s*wp:[a-z0-9_/-]+(?:\s|\/|-->)/iu.test(result)) return refuse();
    return result;
  }
  const next=adjacentBlock(raw,map,block,op.kind);
  if (!next) return refuse();
  const [a,b]=op.kind==="up"?[next,block]:[block,next];
  return splice(raw,a.start,b.end,raw.slice(b.start,b.end)+raw.slice(a.end,b.start)+raw.slice(a.start,a.end));
}
