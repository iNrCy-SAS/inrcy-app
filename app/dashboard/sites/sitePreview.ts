export function plainSiteText(value: string): string {
  if (typeof DOMParser === "undefined") return value.replace(/<[^>]*>/g, " ").trim();
  return new DOMParser().parseFromString(value, "text/html").body.textContent?.trim() || "";
}

type Comparison = {other:string; side:"before"|"after"};
const reviewBlocks = "h1,h2,h3,h4,h5,h6,p,li,blockquote,figcaption,td,th,dt,dd,summary,hr,a,[data-inrcy-image],[data-inrcy-run],[data-inrcy-paint]";
const reviewTags = new Set("h1 h2 h3 h4 h5 h6 div article section p strong b i em u s small sup sub mark cite code pre q br hr span a ul ol li dl dt dd figure figcaption blockquote table tbody thead tfoot tr td th summary".split(" "));
const reviewSkip = new Set("script style noscript base link meta iframe object embed form input select textarea template svg math audio video source track".split(" "));
const reviewStyle = `
  [data-inrcy-attribute]{display:grid;grid-template-columns:3rem minmax(0,1fr);gap:.5rem;margin:.35rem 0;padding:.45rem .65rem;background:#081226;color:#e3ecff;font:13px/1.5 system-ui;border-radius:6px;text-align:start}
  [data-inrcy-attribute] b{color:#a7b6e5;font:600 13px/1.5 monospace}
  [data-inrcy-attribute] bdi{white-space:pre-wrap;overflow-wrap:anywhere}
  [data-inrcy-paint] [data-inrcy-attribute]{grid-template-columns:auto minmax(0,1fr)}
  [data-inrcy-paint] i{display:inline-block;width:.9em;height:.9em;border-radius:4px;box-shadow:0 0 0 1px #ffffff80;vertical-align:middle;margin-inline-end:.55em}
  [data-inrcy-run]{white-space:pre-line}
  [data-inrcy-image],a[data-inrcy-change],[data-inrcy-run]{display:block;margin:.5rem 0}
  [data-inrcy-operation]::before{content:attr(data-inrcy-operation);display:inline-block;margin-inline-end:.65em;color:#e0e9ff;background:#26375a;border-radius:5px;padding:0 .45em;font:600 13px/1.7 system-ui}
  [data-inrcy-change=before]::before{color:#ffbfae}
  [data-inrcy-change=after]::before{color:#93ebd3}
`;

function reviewUrl(value:string|null,siteUrl:string,link:boolean) {
  if (!value) return value;
  try {
    const url=new URL(value,siteUrl);
    if (url.username || url.password || /[\p{C}]/u.test(value)) return "⛔";
    if (["https:","http:"].includes(url.protocol) || link && ["mailto:","tel:"].includes(url.protocol)) return value;
  } catch { /* Invalid URLs stay inert too. */ }
  return "⛔";
}

// Parse only in a detached template. Build a fresh, inert document instead of
// assigning a remote src or href even briefly while preparing the comparison.
function reviewSide(raw:string,siteUrl:string) {
  const doc = new DOMParser().parseFromString("<!doctype html><body>","text/html");
  const source = doc.createElement("template");
  source.innerHTML=raw;
  const attribute = (name:string,value:string|null) => {
    const row=doc.createElement("span"), label=doc.createElement("b"), detail=doc.createElement("bdi");
    row.setAttribute("data-inrcy-attribute",name);
    label.textContent=name;
    detail.textContent=value===null ? "∅" : value==="" ? '""' : value;
    row.append(label,detail);
    return row;
  };
  const copy = (parent:HTMLElement, child:ChildNode, depth:number) => {
    if (depth>128) return;
    if (child.nodeType===3) {
      const text=child.textContent ?? "";
      if (text.trim() && ["body","div","article","section"].includes(parent.localName)) {
        for (const paragraph of text.split(/\n[ \t]*\n/u)) {
          if (!paragraph.trim()) continue;
          const run=doc.createElement("span");
          run.setAttribute("data-inrcy-run","");
          run.textContent=paragraph;
          parent.append(run);
        }
      } else parent.append(text);
      return;
    }
    if (child.nodeType!==1) return;
    const node=child as Element, tag=node.localName;
    if (node.namespaceURI!=="http://www.w3.org/1999/xhtml" || reviewSkip.has(tag)) return;
    const el=doc.createElement(reviewTags.has(tag) ? tag : "span");
    for (const token of node.classList) if (/^has-text-align-(left|center|right)$/u.test(token)) el.classList.add(token);
    // Only the two literal colors editable by the block editor survive. Never
    // attach a source style, URL or variable, even to a detached element.
    const colors=new Map<string,string>();
    for (const part of (node.getAttribute("style") ?? "").split(";")) {
      const match=/^\s*(color|background-color)\s*:\s*(#[0-9a-f]{6})\s*$/iu.exec(part);
      if (match) colors.set(match[1].toLowerCase(),match[2].toLowerCase());
    }
    if (colors.size && !["hr","br"].includes(tag)) {
      const paint=doc.createElement("span");
      paint.setAttribute("data-inrcy-paint","");
      for (const [name,color] of colors) {
        el.style.setProperty(name,color);
        const row=attribute(name,color), swatch=doc.createElement("i");
        swatch.style.backgroundColor=color;
        row.lastElementChild?.prepend(swatch);
        paint.append(row);
      }
      el.append(paint);
    }
    if (tag==="img") {
      el.setAttribute("data-inrcy-image","");
      el.append(attribute("src",reviewUrl(node.getAttribute("src"),siteUrl,false)),attribute("alt",node.getAttribute("alt")));
    } else {
      node.childNodes.forEach(item=>copy(el,item,depth+1));
      if (tag==="a") el.append(attribute("href",reviewUrl(node.getAttribute("href"),siteUrl,true)));
    }
    parent.append(el);
  };
  source.content.childNodes.forEach(child=>copy(doc.body,child,0));
  // Count occurrences so repeated labels still have distinct identities.
  const seen=new Map<string,number>();
  const blocks=[...doc.body.querySelectorAll(reviewBlocks)].filter(node=>!node.parentElement?.closest(reviewBlocks)).map(node=>{
    const html=node.outerHTML, count=(seen.get(html) ?? 0)+1;
    seen.set(html,count);
    return {node,key:count+":"+html};
  });
  return {body:doc.body,blocks};
}

// Measured SEO replacements preserve the markup and order of all text nodes.
// Extract inert text only. If the structure differs, leave comparison to the full preview.
export function seoTextChanges(before:string, after:string) {
  const texts = (html:string) => {
    const source = document.createElement("template");
    source.innerHTML = html;
    for (const node of source.content.querySelectorAll([...reviewSkip].join(","))) node.remove();
    const walker = document.createTreeWalker(source.content, NodeFilter.SHOW_TEXT);
    const runs: string[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim();
      if (text) runs.push(text);
    }
    return runs;
  };
  const oldRuns = texts(before), newRuns = texts(after);
  if (oldRuns.length !== newRuns.length) return [];
  return oldRuns.flatMap((text,i) => text === newRuns[i] ? [] : [{ before:text, after:newRuns[i] }]);
}

function comparisonMarkup(html:string,siteUrl:string,emptyLabel:string,compare:Comparison) {
  const {body,blocks}=reviewSide(html,siteUrl);
  const other=reviewSide(compare.other,siteUrl).blocks;
  const current=new Set(blocks.map(b=>b.key));
  const common=new Map(other.filter(b=>current.has(b.key)).map((b,index)=>[b.key,index]));
  const positions=new Map(other.map((b,index)=>[b.key,index]));
  let rank=0;
  blocks.forEach(({node,key},index)=>{
    const position=positions.get(key);
    if (position===undefined) {
      node.setAttribute("data-inrcy-change",compare.side);
      if (blocks.length>other.length) node.setAttribute("data-inrcy-operation",compare.side==="before"?"−":"+");
    } else if (common.get(key)!==rank++) {
      // Compare only surviving blocks. An insertion/deletion must not mark
      // every following paragraph as a move.
      node.setAttribute("data-inrcy-change",compare.side);
      const order=compare.side==="before" ? [index+1,position+1] : [position+1,index+1];
      node.setAttribute("data-inrcy-operation",order.join(" → "));
    } else if (node.hasAttribute("data-inrcy-paint")) node.remove();
    else node.querySelectorAll('[data-inrcy-attribute="href"],[data-inrcy-paint]').forEach(note=>note.remove());
  });
  if (!body.textContent?.trim() && !body.querySelector("hr,table")) body.textContent=emptyLabel;
  return body.innerHTML;
}

/** A content-only preview: no scripts, navigation, forms or active embeds. */
export function sitePreviewDocument(html: string, siteUrl: string, emptyLabel = "", compare?: Comparison): string {
  let content = "";
  if (typeof DOMParser !== "undefined" && compare) {
    content = comparisonMarkup(html,siteUrl,emptyLabel,compare);
  } else if (typeof DOMParser !== "undefined") {
    const document = new DOMParser().parseFromString(html, "text/html");
    document.querySelectorAll("script,iframe,object,embed,form,base,meta,link,svg,math,video,audio,source,track").forEach(element => element.remove());
    document.querySelectorAll("*").forEach(element => {
      for (const attribute of [...element.attributes]) {
        const name = attribute.name.toLowerCase();
        if (name.startsWith("on") || ["href", "xlink:href", "srcdoc", "srcset", "target", "action", "formaction", "background"].includes(name)) element.removeAttribute(attribute.name);
        if (name === "src") {
          if (element.tagName !== "IMG") { element.removeAttribute(attribute.name); continue; }
          try {
            const url = new URL(attribute.value, siteUrl);
            if (url.protocol === "https:" && !url.username && !url.password || /^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(attribute.value)) element.setAttribute("src", url.href);
            else element.removeAttribute("src");
          } catch { element.removeAttribute("src"); }
        }
      }
    });
    if (!document.body.textContent?.trim() && !document.body.querySelector("img,table,hr") && emptyLabel) {
      document.body.textContent = emptyLabel;
    }
    content = document.body.innerHTML;
  }
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; connect-src 'none'; frame-src 'none'; object-src 'none'; img-src ${compare ? "'none'" : "https: data:"}; style-src 'unsafe-inline'; font-src 'none'; base-uri 'none'; form-action 'none'"><meta name="referrer" content="no-referrer"><style>html{color-scheme:dark;background:#0b152a;color:#dfe9fd}body{box-sizing:border-box;max-width:960px;margin:0 auto;padding:24px;font:15px/1.8 system-ui,sans-serif;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}.has-text-align-left{text-align:left}.has-text-align-center{text-align:center}.has-text-align-right{text-align:right}a{pointer-events:none;color:inherit}h1,h2,h3{color:#f4f6ff;line-height:1.35;letter-spacing:-.02em}h2{margin-top:1.6em}body>:first-child{margin-top:0}li::marker{color:#b7aaff}[data-inrcy-change]{border-inline-start:3px solid;padding:8px 13px;border-radius:4px}[data-inrcy-change=before]{border-color:#f0a999;background:#f0a99912}[data-inrcy-change=after]{border-color:#6ad7b7;background:#6ad7b714}blockquote{border-inline-start:3px solid #818bdb;margin-inline:0;padding-inline-start:16px}@media(max-height:240px){body{padding:10px 16px;font-size:13px;line-height:1.55}h1,h2,h3{margin:.4em 0}}${compare ? reviewStyle : ""}</style></head><body>${content}</body></html>`;
}
