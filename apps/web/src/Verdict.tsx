import { Icon } from './Icon';

export type Answer = 'VERIFIED' | 'DENIED' | 'UNAUTHORIZED';

const icons = { VERIFIED: 'check', DENIED: 'cross', UNAUTHORIZED: 'lock' } as const;

/** DENIED means the contract answered false. UNAUTHORIZED means this address got no answer at all. */
export function Verdict({ answer }: { answer: Answer }) {
  return (
    <div className={`verdict ${answer.toLowerCase()}`} data-testid="verdict">
      <Icon name={icons[answer]} />
      <span>{answer}</span>
    </div>
  );
}
