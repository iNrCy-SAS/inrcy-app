export function plainSiteText(value: string): string {
  if (typeof DOMParser === "undefined") return value.replace(/<[^>]*>/g, " ").trim();
  return new DOMParser().parseFromString(value, "text/html").body.textContent?.trim() || "";
}

/** A content-only preview: no scripts, navigation, forms or active embeds. */
export function sitePreviewDocument(html: string, siteUrl: string, emptyLabel = "", compare?: { other: string; side: "before" | "after" }): string {
  let content = "";
  if (typeof DOMParser !== "undefined") {
    const document = new DOMParser().parseFromString(html, "text/html");
    // The write validator preserves block order. Highlight only changed blocks
    // and never put comparison markup into the text sent back to WordPress.
    if (compare) {
      const blocks = "h1,h2,h3,h4,h5,h6,p,li,blockquote,figcaption,td,th";
      const other = new DOMParser().parseFromString(compare.other, "text/html").body.querySelectorAll(blocks);
      document.body.querySelectorAll(blocks).forEach((node, i) => {
        if (node.outerHTML !== other[i]?.outerHTML) node.setAttribute("data-inrcy-change", compare.side);
      });
    }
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
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; connect-src 'none'; frame-src 'none'; object-src 'none'; img-src https: data:; style-src 'unsafe-inline'; font-src 'none'; base-uri 'none'; form-action 'none'"><meta name="referrer" content="no-referrer"><style>html{color-scheme:dark;background:#0b152a;color:#dfe9fd}body{box-sizing:border-box;max-width:960px;margin:0 auto;padding:24px;font:15px/1.8 system-ui,sans-serif;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}.has-text-align-left{text-align:left}.has-text-align-center{text-align:center}.has-text-align-right{text-align:right}a{pointer-events:none;color:inherit}h1,h2,h3{color:#f4f6ff;line-height:1.35;letter-spacing:-.02em}h2{margin-top:1.6em}body>:first-child{margin-top:0}li::marker{color:#b7aaff}[data-inrcy-change]{border-inline-start:3px solid;padding:8px 13px;border-radius:4px}[data-inrcy-change=before]{border-color:#f0a999;background:#f0a99912}[data-inrcy-change=after]{border-color:#6ad7b7;background:#6ad7b714}blockquote{border-inline-start:3px solid #818bdb;margin-inline:0;padding-inline-start:16px}@media(max-height:240px){body{padding:10px 16px;font-size:13px;line-height:1.55}h1,h2,h3{margin:.4em 0}}</style></head><body>${content}</body></html>`;
}
