import ts from "typescript";

// Names, logos and notations stay identical in every locale. Match whole
// labels only, never sentences containing a product name.
const invariantLabels = new Set([
  "Threads", "Snapchat", "Bluesky", "Dailymotion", "Spotlight", "Epidemic Sound",
  "Google Analytics 4", "iNrCy", "iN", "iNr’Studio", "iNr’Badge", "iNr’Assistant",
  "iNr’ADS", "iNr’Annuaire", "iNrCalendar", "Agent", "Inter", "Arial", "Georgia", "Verdana",
  "Tx", "Aa", "−1 s", "+1 s", ".pdf · .docx · .xlsx · .csv · .txt",
]);

const property = node => ts.isIdentifier(node) || ts.isStringLiteralLike(node) ? node.text : "";
const callee = node => ts.isPropertyAccessExpression(node) ? node.name.text : property(node);
function translatedCall(node) {
  if (!ts.isCallExpression(node) || !/^(?:t|i18nT|bubble|workspaceT)$/.test(callee(node.expression))) return false;
  const [key] = node.arguments;
  return Boolean(key && ts.isStringLiteralLike(key) && /^[a-zA-Z][\w.-]*$/.test(key.text));
}

/** The raw --list-hardcoded report still includes these. Only exclude
 * non-copy from translation suggestions and automated replacement. */
export function isPresentationToken({ node, message, kind }) {
  const parent = node.parent;
  if (invariantLabels.has(message)) return true;
  if (/^(?:iNrCy|Agent) \{value0\}(?: · \{value1\})?$/.test(message)) return true;
  if (/^(?:· iNrCy|(?:\{value0\} )?· Epidemic Sound|Epidemic Sound ↗)$/.test(message)) return true;
  if (kind === "jsx-text" && (message === "&nbsp;" || /^(?=.*ln\()[\d ×+()ACDPVOln/]+$/.test(message))) return true;
  if (ts.isCallExpression(parent) && parent.arguments[0] === node) {
    if (translatedCall(parent) || ["useTranslations", "getTranslations"].includes(callee(parent.expression))) return true;
    if (callee(parent.expression) === "execCommand" && message === "insertText") return true;
    if (callee(parent.expression) === "endsWith" && message === "ByChannel") return true;
    if (callee(parent.expression) === "startsWith" && parent.expression.getText() === "entry.template.startsWith" &&
      message === "Informations manquantes :") return true;
  }
  if (ts.isPropertyAssignment(parent) && property(parent.name) === "command" &&
    /^(?:formatBlock|insertUnorderedList|removeFormat)$/.test(message)) return true;
  if (ts.isCaseClause(parent) && parent.expression === node) {
    // Match lookup inputs, not the translated text on the right hand side.
    if (/^(?:invalidCredentials|emailUnconfirmed|linkUnavailable)$/.test(message)) return true;
    if (parent.statements.some(statement => ts.isReturnStatement(statement) && statement.expression && translatedCall(statement.expression))) return true;
  }
  if (ts.isBinaryExpression(parent) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(parent.operatorToken.kind)) return true;
  if (ts.isLiteralTypeNode(parent)) return true;
  if (ts.isParameter(parent) && property(parent.name) === "timezone" && message === "Europe/Paris") return true;
  if (ts.isBinaryExpression(parent) && ts.isElementAccessExpression(parent.parent) &&
    parent.parent.argumentExpression === parent && /^[a-zA-Z][\w.-]*$/.test(message)) return true;
  if (kind === "helper-literal" && /^\{value0\}(?:-generation-warning-\{value1\}|T12:00:00)$/.test(message)) return true;
  return false;
}

/** A server fallback is registered only when its French source has a
 * nonempty native counterpart under the same key in every supported locale. */
export function nativeErrorSources(source, languages) {
  const messages = new Set();
  const declaration = source.statements.filter(ts.isVariableStatement)
    .flatMap(statement => [...statement.declarationList.declarations])
    .find(item => property(item.name) === "LOCALIZED_ERROR_COPY");
  const table = declaration?.initializer;
  if (!table || !ts.isObjectLiteralExpression(table) || !languages.includes("fr")) return messages;
  const rows = new Map();
  for (const locale of table.properties) {
    if (!ts.isPropertyAssignment(locale) || !ts.isObjectLiteralExpression(locale.initializer)) continue;
    const row = new Map();
    for (const entry of locale.initializer.properties) {
      if (ts.isPropertyAssignment(entry) && ts.isStringLiteralLike(entry.initializer)) {
        row.set(property(entry.name), entry.initializer.text.trim());
      }
    }
    rows.set(property(locale.name), row);
  }
  for (const [key, value] of rows.get("fr") || []) {
    if (value && languages.every(lang => rows.get(lang)?.get(key))) messages.add(value);
  }
  return messages;
}
