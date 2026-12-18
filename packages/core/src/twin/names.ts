// The field names a probe mentions, read from its syntax tree. The twin generator uses them so a probe that asks about
// `header("x-trace-id")` finds that column in some rows instead of a column that does not exist. Probe text only: the
// vendor's own question, never a file (I-1).
import type { Agg, Ast, FieldRef, Operand, Output, Pred } from '../probe/ast';
import { exhaustive } from '../probe/exhaustive';

/** Schema field names (`status`, `header.cookie`, `has_header.x`) used anywhere in the probe, each once. */
export function fieldNamesOf(ast: Ast): string[] {
  const names = new Set<string>();
  const ref = (f: FieldRef): void => void names.add(f.schemaName);
  const operand = (o: Operand): void => {
    if (o.kind === 'field') ref(o);
  };
  const pred = (p: Pred): void => {
    switch (p.kind) {
      case 'and':
      case 'or':
        p.parts.forEach(pred);
        return;
      case 'not':
      case 'window':
        pred(p.inner);
        return;
      case 'cmp':
        operand(p.left);
        operand(p.right);
        return;
      case 'in':
        operand(p.operand);
        return;
      default:
        exhaustive(p);
    }
  };
  const agg = (a: Agg): void => {
    if (a.kind === 'stat') ref(a.field);
  };
  const output = (o: Output): void => {
    switch (o.kind) {
      case 'agg-buckets':
      case 'agg-bool':
        agg(o.agg);
        return;
      case 'same':
        ref(o.a.field);
        ref(o.b.field);
        return;
      case 'pick-dict':
        ref(o.picked.field);
        return;
      default:
        exhaustive(o);
    }
  };
  if (ast.where !== undefined) pred(ast.where);
  if (ast.group !== undefined) ref(ast.group.by);
  output(ast.output);
  return [...names];
}
