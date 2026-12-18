import { parseFragment, serialize, type DefaultTreeAdapterTypes } from "parse5";
import { findTemplateSignatureOffset, stripTemplateSignatureBlock } from "./mailTemplateCleanup";
import { sanitizeRichMailHtml, textToRichMailHtml } from "./mailRichText";

type MailNode = DefaultTreeAdapterTypes.ChildNode;
type MailParent = DefaultTreeAdapterTypes.ParentNode;

/**
 * Strip a template signature from sanitized HTML without rebuilding the authored
 * message from plain text. Rebuilding would lose named links and font choices.
 */
export function stripRichMailTemplateSignature(html: string): string {
  const cleanHtml = sanitizeRichMailHtml(html);
  if (!cleanHtml) return "";
  const fragment = parseFragment(cleanHtml);
  const starts = new Map<MailNode, number>();
  let visibleText = "";
  const visit = (parent: MailParent) => {
    for (const node of parent.childNodes) {
      starts.set(node, visibleText.length);
      if (node.nodeName === "#text") {
        visibleText += (node as DefaultTreeAdapterTypes.TextNode).value.replace(/\u00a0/g, " ");
      } else if ("tagName" in node) {
        if (node.tagName === "br") visibleText += "\n";
        else {
          visit(node);
          if (node.tagName === "div" || node.tagName === "p") visibleText += "\n";
        }
      }
    }
  };
  visit(fragment);
  const end = findTemplateSignatureOffset(visibleText);
  if (end === null) return cleanHtml;
  const trim = (parent: MailParent) => {
    parent.childNodes = parent.childNodes.filter((node) => {
      const start = starts.get(node) ?? end;
      if (start >= end) return false;
      if (node.nodeName === "#text") {
        const textNode = node as DefaultTreeAdapterTypes.TextNode;
        textNode.value = textNode.value.slice(0, end - start);
      } else if ("childNodes" in node) trim(node);
      return true;
    });
  };
  trim(fragment);
  return serialize(fragment);
}

export function prepareRichMailBody(text: string, html: string) {
  const bodyText = stripTemplateSignatureBlock(text);
  const bodyHtml = stripRichMailTemplateSignature(html);
  return { text: bodyText, html: bodyHtml.trim() ? bodyHtml : textToRichMailHtml(bodyText) };
}
