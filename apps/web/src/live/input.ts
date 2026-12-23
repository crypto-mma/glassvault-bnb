import { type Address, getAddress, isAddress, parseUnits } from 'viem';

const MAX_UINT64 = 2n ** 64n - 1n;

export function readAddress(text: string, label: string): Address {
  if (!isAddress(text.trim())) throw new Error(`${label} is not a valid address.`);
  return getAddress(text.trim());
}

export function readAmount(text: string, label: string) {
  const clean = text.replaceAll(',', '').trim();
  if (!/^\d+(\.\d{1,6})?$/.test(clean)) throw new Error(`${label} must be a number with up to 6 decimals.`);
  const units = parseUnits(clean, 6);
  if (units === 0n || units > MAX_UINT64) throw new Error(`${label} is out of range.`);
  return units;
}

export function shareLink(name: 'proof' | 'employer', value: string) {
  return `${window.location.origin}${window.location.pathname}?${name}=${value}`;
}
