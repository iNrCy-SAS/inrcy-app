/** Fixed application code shared with the static publication. Never interpolate project or feed data. */
export const SITE_NEWS_RESIZE_SCRIPT = String.raw`
window.addEventListener("message", function (event) {
  var message = event.data;
  if (!message || message.source !== "inrcy-embed" || message.frameId !== "inrcy-site-news") return;
  if (message.type !== "inrcy:embed-ready" && message.type !== "inrcy:embed-resize") return;
  var frame = document.querySelector(".inrcy-site-news iframe#inrcy-site-news");
  // The trusted widget is deliberately sandboxed to an opaque origin.
  if (!frame || event.origin !== "null" || frame.contentWindow !== event.source) return;
  var address = new URL(frame.src);
  if (address.origin !== "https://app.inrcy.com" || address.pathname !== "/embed/actus") return;
  var height = message.height;
  if (!Number.isSafeInteger(height) || height < 140 || height > 250000) return;
  if (frame.style.height !== height + "px") frame.style.height = height + "px";
  if (message.type === "inrcy:embed-ready" || !frame.hasAttribute("data-news-connected")) {
    frame.setAttribute("data-news-connected", "");
    frame.contentWindow.postMessage({ source: "inrcy-host", type: "inrcy:embed-init", frameId: frame.id }, "*");
  }
});`;
