// The guided demo's three ready-made questions in the compose card (demo step 1.8): two the gate refuses and one a
// customer's policy withholds. Only the demo shows them (`PanelApp` gets `demo` from the Veil page's Demo tab, never from
// the issue panel), so they live in their own chunk with the demo's sample data and are fetched only then.
import { t } from '../shared/copy';
import { DEMO_SECRET_QUESTION, HOSTILE_EMAIL, HOSTILE_TOKEN } from '../shared/demo';
import { Button, Muted } from '../shared/ui';

export function DemoTools(props: {
  /** True while a question is going out or no partner is chosen. */
  disabled: boolean;
  /** The last hostile question was rejected on this side before it left. */
  rejectedHere: boolean;
  /** Send a question the gate should refuse; say so if this side rejects it before sending. */
  onHostile: (text: string) => void;
  /** Send the question the customer's policy withholds. */
  onAsk: (text: string) => void;
}) {
  return (
    <div>
      <Muted>{t('tx.demo.hostile.note')}</Muted>
      <div className="vl-row">
        <Button isDisabled={props.disabled} onClick={() => { props.onHostile(HOSTILE_TOKEN); }}>
          {t('tx.demo.hostile.token')}
        </Button>
        <Button isDisabled={props.disabled} onClick={() => { props.onHostile(HOSTILE_EMAIL); }}>
          {t('tx.demo.hostile.email')}
        </Button>
        <Button isDisabled={props.disabled} onClick={() => { props.onAsk(DEMO_SECRET_QUESTION); }}>
          {t('tx.demo.secret')}
        </Button>
      </div>
      {props.rejectedHere ? <Muted>{t('tx.demo.hostile.notsent')}</Muted> : null}
    </div>
  );
}
