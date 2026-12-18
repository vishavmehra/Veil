// A question read back in plain words, from its parsed form. This is the faithful-translation check for a drafted
// question (design-doc §16, English-to-claim): the sentence comes from the probe's own syntax tree, not from the English
// that produced it, so a wrong draft reads wrong. Words come from copy.ts; names and values come from the probe text.
import type { Ast, CmpOp, FieldRef, Operand, Output, Picked, Pred } from '@veil/core';
import { t } from './copy';
import type { CopyId } from './copy';

const bare = (f: FieldRef): string => {
  const name = f.schemaName.slice(f.form.length + 1);
  switch (f.form) {
    case 'path':
      return f.schemaName;
    case 'header':
      return t('tx.read.hdrval', { n: name });
    case 'query':
      return t('tx.read.qryval', { n: name });
    case 'has_header':
      return t('tx.read.hashdr', { n: name });
    default: {
      const unreachable: never = f.form;
      return String(unreachable);
    }
  }
};

const operand = (o: Operand): string => {
  if (o.kind === 'int') return String(o.value);
  if (o.kind === 'str') return JSON.stringify(o.value);
  return o.form === 'header' || o.form === 'query' ? t('tx.read.the', { x: bare(o) }) : bare(o);
};

const CMP: Readonly<Record<CmpOp, CopyId>> = {
  '==': 'tx.read.eq',
  '!=': 'tx.read.ne',
  '<': 'tx.read.lt',
  '<=': 'tx.read.le',
  '>': 'tx.read.gt',
  '>=': 'tx.read.ge',
};

/** `has_header("x") == 0 / 1` reads as "it has no x header" / "it has the x header". */
function headerPresence(p: Extract<Pred, { kind: 'cmp' }>): string | undefined {
  const { left, right } = p;
  if (left.kind !== 'field' || left.form !== 'has_header' || right.kind !== 'int' || p.op !== '==') return undefined;
  if (right.value !== 0 && right.value !== 1) return undefined;
  return t(right.value === 0 ? 'tx.read.nohdr' : 'tx.read.hashdr', { n: left.schemaName.slice('has_header.'.length) });
}

/** A part of an and/or is bracketed when it is itself an and/or, so the order of reading is the order of evaluation. */
const part = (p: Pred, parent: 'and' | 'or'): string =>
  (p.kind === 'and' || p.kind === 'or') && p.kind !== parent ? t('tx.read.paren', { a: pred(p) }) : pred(p);

function pred(p: Pred): string {
  switch (p.kind) {
    case 'and':
    case 'or': {
      const id: CopyId = p.kind === 'and' ? 'tx.read.and' : 'tx.read.or';
      return p.parts.map((q) => part(q, p.kind)).reduce((a, b) => t(id, { a, b }));
    }
    case 'not':
      return t('tx.read.not', { a: pred(p.inner) });
    case 'cmp':
      return headerPresence(p) ?? t(CMP[p.op], { l: operand(p.left), r: operand(p.right) });
    case 'in':
      return t('tx.read.in', { l: operand(p.operand), r: p.values.map(operand).join(', ') });
    case 'window':
      return t(p.dir === 'after' ? 'tx.read.after' : 'tx.read.before', { ms: p.withinMs, cond: pred(p.inner) });
    default: {
      const unreachable: never = p;
      return String(unreachable);
    }
  }
}

const pickWord = (p: Picked): string => t(p.pick === 'first' ? 'tx.read.first' : 'tx.read.last');

function sentence(out: Output, src: string, where: string, group: string): string {
  switch (out.kind) {
    case 'agg-buckets':
      if (out.agg.kind === 'stat') return t('tx.read.stat', { fn: out.agg.fn, what: bare(out.agg.field), src, where, group });
      return t(out.agg.kind === 'count' ? 'tx.read.count' : 'tx.read.exists', { src, where, group });
    case 'agg-bool':
      return t('tx.read.exists', { src, where, group });
    case 'same':
      if (out.a.field.schemaName === out.b.field.schemaName && out.a.pick === 'first' && out.b.pick === 'last') {
        return t('tx.read.same', { src, where, what: bare(out.a.field) });
      }
      return t('tx.read.same.other', {
        a: t('tx.read.pickof', { pick: pickWord(out.a), what: bare(out.a.field) }),
        b: t('tx.read.pickof', { pick: pickWord(out.b), what: bare(out.b.field) }),
        src,
        where,
      });
    case 'pick-dict':
      return t('tx.read.pick', { pick: pickWord(out.picked), what: bare(out.picked.field), src, where });
    default: {
      const unreachable: never = out;
      return String(unreachable);
    }
  }
}

/** One sentence that says what the question asks, using only the question's own words and the fixed wording in copy.ts. */
export function readBack(ast: Ast): string {
  const src = t(ast.source === 'requests' ? 'tx.read.src.requests' : 'tx.read.src.lines');
  const where = ast.where === undefined ? '' : t('tx.read.where', { cond: pred(ast.where) });
  const group = ast.group === undefined ? '' : t('tx.read.groupby', { by: ast.group.by.schemaName });
  return sentence(ast.output, src, where, group);
}
