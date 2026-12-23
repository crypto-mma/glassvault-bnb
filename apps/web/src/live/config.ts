import { cleartext } from '@zama-fhe/sdk';
import { type FheChain, bscTestnet as zamaBscTestnet } from '@zama-fhe/sdk/chains';
import { web } from '@zama-fhe/sdk/web';
import { createPublicClient, http, isAddress } from 'viem';
import { bscTestnet, hardhat } from 'viem/chains';

import results from '../../../../bench/results.json';
import { localZamaChain } from './localChain';

const env = import.meta.env;
const isLocal = env.VITE_CHAIN_ID === '31337';

export const chain = isLocal ? hardhat : bscTestnet;
/** The local node computes on clear values. BSC Testnet encrypts in the browser and decrypts through Zama. */
export const relayer = () => (isLocal ? cleartext() : web());

const configuredVault: unknown = env.VITE_GLASSVAULT_ADDRESS;
const vault =
  typeof configuredVault === 'string' && configuredVault !== '' ? configuredVault : results.bscTestnet.vault;
if (!isAddress(vault)) throw new Error('VITE_GLASSVAULT_ADDRESS is not an address');
export const vaultAddress = vault;

const defaultRpc = isLocal ? 'http://127.0.0.1:8545' : 'https://bsc-testnet-rpc.publicnode.com';
const configuredRpc: unknown = env.VITE_RPC_URL;
const rpcUrl = typeof configuredRpc === 'string' && configuredRpc !== '' ? configuredRpc : defaultRpc;
export const zamaChain: FheChain = { ...(isLocal ? localZamaChain : zamaBscTestnet), network: rpcUrl };
export const publicClient = createPublicClient({ chain, transport: http(rpcUrl) });
