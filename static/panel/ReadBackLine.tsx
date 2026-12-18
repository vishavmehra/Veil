// The question read back in plain words under a valid draft (design-doc §16): one line, from the question's own syntax
// tree. It is a lazy part of the issue panel (./lazy-parts), fetched as soon as the panel has drawn, so the panel's first
// download does not carry the read-back sentences.
import type { Ast } from '@veil/core';
import { t } from '../shared/copy';
import { readBack } from '../shared/readback';

export function ReadBackLine(props: { ast: Ast }) {
  return <p className="vl-muted">{t('tx.claim.read')}: {readBack(props.ast)}</p>;
}
