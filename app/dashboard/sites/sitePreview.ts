export function plainSiteText(value: string): string {
  if (typeof DOMParser === "undefined") return value.replace(/<[^>]*>/g, " ").trim();
  return new DOMParser().parseFromString(value, "text/html").body.textContent?.trim() || "";
}

/** A content-only preview: no scripts, navigation, forms or active embeds. */
export function sitePreviewDocument(html: string, siteUrl: string): string {
  let content = "";
  if (typeof DOMParser !== "undefined") {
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
    content = document.body.innerHTML;
  }
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; connect-src 'none'; frame-src 'none'; object-src 'none'; img-src https: data:; style-src 'unsafe-inline'; font-src 'none'; base-uri 'none'; form-action 'none'"><meta name="referrer" content="no-referrer"><style>html{background:#fff;color:#17233b}body{box-sizing:border-box;max-width:960px;margin:0 auto;padding:24px;font:15px/1.8 system-ui,sans-serif;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}.has-text-align-left{text-align:left}.has-text-align-center{text-align:center}.has-text-align-right{text-align:right}a{pointer-events:none;color:inherit}h1,h2,h3{line-height:1.35}@media(max-height:240px){body{padding:10px 16px;font-size:13px;line-height:1.55}h1,h2,h3{margin:.4em 0}}</style></head><body>${content}</body></html>`;
}
