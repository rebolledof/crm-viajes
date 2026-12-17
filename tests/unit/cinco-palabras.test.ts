// SPEC-006 parte B · AC-614 (RF-604): los textos de la interfaz usan las cinco palabras. Ninguno dice
// "oportunidad", "contacto", "conversación", "lead" ni "seguimiento" (sí pueden seguir en el código,
// en las direcciones web y en los códigos internos).
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOTS = ["src/app", "src/components", "src/domain", "src/server/errors.ts"];
const FORBIDDEN = /\b(oportunidad(es)?|contactos?|conversaci[oó]n(es)?|leads?|seguimientos?)\b/i;
// Códigos, rutas, clases de CSS y nombres de campos: no son texto que lea una persona.
const CODE_LIKE = /^[a-z0-9_.:/\-[\]#?=&{}$@*]+$/;
const SKIP_ATTRS = new Set(["className", "href", "name", "id", "key", "htmlFor", "action", "type", "value", "src"]);

function files(p: string): string[] {
  if (statSync(p).isFile()) return /\.(tsx?|ts)$/.test(p) ? [p] : [];
  return readdirSync(p).flatMap((f) => files(join(p, f)));
}

/** Textos visibles: texto de JSX y literales de cadena que no son códigos ni atributos técnicos. */
export function visibleTexts(file: string): { line: number; text: string }[] {
  const src = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: { line: number; text: string }[] = [];
  const add = (node: ts.Node, text: string) => {
    const t = text.trim();
    if (!t || CODE_LIKE.test(t)) return;
    out.push({ line: src.getLineAndCharacterOfPosition(node.getStart()).line + 1, text: t });
  };
  const skip = (node: ts.Node): boolean => {
    const p = node.parent;
    if (!p) return false;
    if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isExternalModuleReference(p)) return true;
    if (ts.isJsxAttribute(p) && SKIP_ATTRS.has(p.name.getText())) return true;
    if (ts.isJsxExpression(p) && p.parent && ts.isJsxAttribute(p.parent) && SKIP_ATTRS.has(p.parent.name.getText())) return true;
    if (ts.isPropertyAssignment(p) && p.name === node) return true;
    if (ts.isCaseClause(p) || ts.isElementAccessExpression(p) || ts.isLiteralTypeNode(p)) return true;
    if (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(p.operatorToken.kind)) return true;
    if (ts.isCallExpression(p) && /(\.(startsWith|includes|endsWith|get|getAll|has)|sql|eq)$/.test(p.expression.getText())) return true;
    return false;
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) add(node, node.getText());
    else if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && !skip(node)) add(node, node.text);
    else if (ts.isTemplateExpression(node) && !skip(node)) add(node, [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(""));
    // Comentarios y tipos no se ven.
    if (ts.isTypeNode(node) && !ts.isLiteralTypeNode(node)) return;
    ts.forEachChild(node, visit);
  };
  visit(src);
  return out;
}

describe("las cinco palabras (AC-614)", () => {
  it("ningún texto de la interfaz dice oportunidad, contacto, conversación, lead ni seguimiento", () => {
    const bad = ROOTS.flatMap((r) => files(r))
      .flatMap((f) => visibleTexts(f).map((v) => ({ ...v, f })))
      .filter((v) => FORBIDDEN.test(v.text))
      .map((v) => `${v.f}:${v.line}  ${v.text.slice(0, 120)}`);
    expect(bad).toEqual([]);
  });

  // SPEC-009 AC-900 agrega "Cotizaciones" entre Viajes y Tareas (cotización es una de las cinco palabras).
  it("el menú principal dice Mi día · Bandeja · Clientes · Viajes · Cotizaciones · Tareas", () => {
    const layout = readFileSync("src/app/app/layout.tsx", "utf8");
    const main = layout.slice(layout.indexOf("const main: NavItem[]"), layout.indexOf("const admin: NavItem[]"));
    expect([...main.matchAll(/label: "([^"]+)"/g)].map((m) => m[1])).toEqual(["Mi día", "Bandeja", "Clientes", "Viajes", "Cotizaciones", "Tareas"]);
  });
});
