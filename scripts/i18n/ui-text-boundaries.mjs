import ts from "typescript";

/** Follow only rendered branches; conditions, class names and translation keys are not copy. */
export function directConditionalUiLiteral(node, isUiAttribute) {
  let current = node;
  while (current.parent) {
    const parent = current.parent;
    if (ts.isJsxExpression(parent)) {
      return !ts.isJsxAttribute(parent.parent) || isUiAttribute(parent.parent.name.getText());
    }
    if (ts.isParenthesizedExpression(parent)) { current = parent; continue; }
    if (ts.isConditionalExpression(parent) && (parent.whenTrue === current || parent.whenFalse === current)) {
      current = parent; continue;
    }
    if (ts.isBinaryExpression(parent) && parent.right === current &&
      [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(parent.operatorToken.kind)) {
      current = parent; continue;
    }
    return false;
  }
  return false;
}

/** Native locale dictionaries (including the standalone widget) already
 * contain translations. Verify every key in every language before treating
 * the table as localized. Keep incomplete or computed tables in the audit. */
export function localizedDictionaryLiterals(source, languages) {
  const complete = new Set();
  const constants = new Map();
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.Const)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.initializer) constants.set(declaration.name.text, declaration.initializer);
    }
  }
  function literalRow(value) {
    const row = ts.isIdentifier(value) ? constants.get(value.text) : value;
    if (!row) return null;
    if (ts.isStringLiteralLike(row)) return new Map([["", row]]);
    if (ts.isArrayLiteralExpression(row)) return new Map(row.elements.map((item, index) => [index, item]));
    if (!ts.isObjectLiteralExpression(row)) return null;
    const entries = new Map();
    for (const item of row.properties) {
      if (!ts.isPropertyAssignment(item) || !ts.isIdentifier(item.name) && !ts.isStringLiteral(item.name)) return null;
      entries.set(item.name.text, item.initializer);
    }
    return entries.size === row.properties.length ? entries : null;
  }
  function collectRows(values, literals) {
    if (values.every(node => ts.isStringLiteralLike(node) && node.text.trim())) {
      literals.push(...values);
      return true;
    }
    if (!values.every(node => ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node))) return false;
    const rows = values.map(literalRow);
    const keys = [...(rows[0]?.keys() ?? [])];
    return keys.length > 0 && rows.every(row => row?.size === keys.length && keys.every(key => row.has(key)))
      && keys.every(key => collectRows(rows.map(row => row.get(key)), literals));
  }
  function visit(node) {
    if (ts.isObjectLiteralExpression(node) && node.properties.length === languages.length) {
      const table = literalRow(node);
      if (table && languages.every(code => table.has(code))) {
        const values = languages.map(code => table.get(code)).map(node => ts.isIdentifier(node) ? constants.get(node.text) : node);
        const literals = [];
        if (values.every(Boolean) && collectRows(values, literals)) {
          for (const literal of literals) complete.add(literal);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return complete;
}
