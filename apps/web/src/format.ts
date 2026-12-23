import { formatUnits } from 'viem';

const TOKEN_DECIMALS = 6;

/** 4815162342n becomes "4,815.162342". Whole amounts drop the fraction. */
export function amount(units: bigint | string) {
  const [whole, fraction] = formatUnits(BigInt(units), TOKEN_DECIMALS).split('.');
  const grouped = BigInt(whole).toLocaleString('en-US');
  return fraction ? `${grouped}.${fraction}` : grouped;
}

/** 5200000000 becomes "5,200.00". */
export const money = (units: string) =>
  Number(formatUnits(BigInt(units), TOKEN_DECIMALS)).toLocaleString('en-US', { minimumFractionDigits: 2 });

export const integer = (value: number | bigint) => value.toLocaleString('en-US');

export const seconds = (milliseconds: number) => `${(milliseconds / 1000).toFixed(1)}\u00a0s`;

export const shortAddress = (address: string) => `${address.slice(0, 6)}...${address.slice(-4)}`;

/** The end of a handle holds the chain and the encrypted type, so more of it is worth showing. */
export const shortHandle = (handle: string) => `${handle.slice(0, 10)}...${handle.slice(-8)}`;

/** The public record of a transaction or a contract. */
export const scanUrl = (kind: 'tx' | 'address', id: string) => `https://testnet.bscscan.com/${kind}/${id}`;

export const dateTime = (seconds: bigint) =>
  new Date(Number(seconds) * 1000).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
