import { ZamaSDK, indexedDBStorage } from '@zama-fhe/sdk';
import { createConfig } from '@zama-fhe/sdk/viem';
import { useCallback, useEffect, useState } from 'react';
import {
  type Abi,
  type Address,
  type ContractFunctionArgs,
  type ContractFunctionName,
  type EIP1193Provider,
  type Hex,
  type WalletClient,
  createWalletClient,
  custom,
  getAddress,
} from 'viem';

import { aclAbi } from './abi';
import { chain, publicClient, relayer, zamaChain } from './config';

declare global {
  interface Window {
    ethereum?: EIP1193Provider;
  }
}

export type Session = { account: Address; wallet: WalletClient; sdk: ZamaSDK };

const UNKNOWN_CHAIN = 4902;

async function ensureChain(wallet: WalletClient) {
  if ((await wallet.getChainId()) === chain.id) return;
  try {
    await wallet.switchChain({ id: chain.id });
  } catch (error) {
    if ((error as { code?: number }).code !== UNKNOWN_CHAIN) throw error;
    await wallet.addChain({ chain });
    await wallet.switchChain({ id: chain.id });
  }
}

function openSession(provider: EIP1193Provider, account: Address): Session {
  const wallet = createWalletClient({ account, chain, transport: custom(provider) });
  const sdk = new ZamaSDK(
    createConfig({
      chains: [zamaChain],
      publicClient,
      walletClient: wallet,
      ethereum: provider,
      storage: indexedDBStorage,
      relayers: { [zamaChain.id]: relayer() },
      telemetry: 'off',
    }),
  );
  return { account, wallet, sdk };
}

export function useSession() {
  const [session, setSession] = useState<Session>();
  const provider = window.ethereum;

  const connect = useCallback(async () => {
    if (!provider) throw new Error('No wallet found. Install a browser wallet such as MetaMask, then reload.');
    const [account] = await provider.request({ method: 'eth_requestAccounts' });
    const next = openSession(provider, getAddress(account));
    await ensureChain(next.wallet);
    setSession(next);
  }, [provider]);

  useEffect(() => {
    if (!provider || !session) return;
    const onAccounts = (accounts: Address[]) => {
      const account = accounts.at(0);
      setSession(account ? openSession(provider, getAddress(account)) : undefined);
    };
    provider.on('accountsChanged', onAccounts);
    return () => {
      provider.removeListener('accountsChanged', onAccounts);
      session.sdk.dispose();
    };
  }, [provider, session]);

  return { session, connect };
}

/** Simulates first, so a revert is explained before the wallet asks for a signature. */
export async function send<const TAbi extends Abi, TName extends ContractFunctionName<TAbi, 'nonpayable'>>(
  { account, wallet }: Session,
  call: { address: Address; abi: TAbi; functionName: TName; args: ContractFunctionArgs<TAbi, 'nonpayable', TName> },
) {
  await ensureChain(wallet);
  // viem cannot narrow a generic ABI here. The signature above already checked the call.
  await publicClient.simulateContract({ ...call, account } as never);
  const hash = await wallet.writeContract({ ...call, account, chain } as never);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error('The transaction was mined but reverted.');
  return receipt;
}

export const canDecrypt = (handle: Hex, account: Address) =>
  publicClient.readContract({
    address: zamaChain.aclContractAddress,
    abi: aclAbi,
    functionName: 'persistAllowed',
    args: [handle, account],
  });

/** One wallet signature lets this browser decrypt for the listed contracts. Later calls reuse it. */
export async function decrypt({ sdk, wallet }: Session, contract: Address, handles: Hex[]) {
  await ensureChain(wallet);
  await sdk.permits.grantPermit([contract]);
  const values = await sdk.decryption.decryptValues(
    handles.map((encryptedValue) => ({ encryptedValue, contractAddress: contract })),
  );
  return handles.map((handle) => {
    const value = values[handle];
    if (value === undefined) throw new Error('Zama returned no value for this ciphertext.');
    return value;
  });
}
