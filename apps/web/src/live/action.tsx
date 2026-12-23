import { useState } from 'react';
import { BaseError, ContractFunctionRevertedError } from 'viem';

const reverts: Record<string, string> = {
  SelfPayment: 'An employer cannot pay their own address.',
  InvalidAddress: 'That address is not valid.',
  InvalidThreshold: 'The threshold must be above zero.',
  InvalidPayslipCount: 'You do not have that many payslips from this employer.',
  UnknownProof: 'There is no proof with this number.',
};

const USER_REJECTED = 4001;

function explain(error: unknown) {
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    if ((cause as { code?: unknown }).code === USER_REJECTED) return 'You declined the request in your wallet.';
  }
  if (error instanceof BaseError) {
    const revert = error.walk((cause) => cause instanceof ContractFunctionRevertedError);
    const name = revert instanceof ContractFunctionRevertedError ? revert.data?.errorName : undefined;
    return (name && reverts[name]) ?? error.shortMessage;
  }
  return error instanceof Error ? error.message : String(error);
}

type State = { status: 'idle' | 'pending' | 'ok' | 'error'; message: string };

/** Runs one user action at a time and keeps its progress or outcome for <Outcome>. */
export function useAction() {
  const [state, setState] = useState<State>({ status: 'idle', message: '' });
  const run = async (action: (progress: (message: string) => void) => Promise<string>) => {
    const progress = (message: string) => {
      setState({ status: 'pending', message });
    };
    progress('Working');
    try {
      setState({ status: 'ok', message: await action(progress) });
    } catch (error) {
      setState({ status: 'error', message: explain(error) });
    }
  };
  return { state, run, pending: state.status === 'pending' };
}

export function Outcome({ state }: { state: State }) {
  if (!state.message) return null;
  return (
    <p className={`message ${state.status}`} role={state.status === 'error' ? 'alert' : 'status'}>
      {state.message}
    </p>
  );
}
