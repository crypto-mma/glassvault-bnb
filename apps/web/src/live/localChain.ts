import { hardhat } from '@zama-fhe/sdk/chains';

/**
 * `npx hardhat node` signs for a different gateway than the SDK's Hardhat preset expects, so encryption is refused
 * without these values. They are what eip712Domain() of the node's InputVerifier and KMSVerifier returns.
 */
export const localZamaChain = {
  ...hardhat,
  gatewayChainId: 100_733_346_448_153,
  verifyingContractAddressInputVerification: '0x6189F6c0c3E40B4a3c72ec86262295D78d845297',
  verifyingContractAddressDecryption: '0xEaaA2FC6BC259dF015Aa7Dc8e59e0B67df622721',
} as const;
