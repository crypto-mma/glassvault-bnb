import fhevmPlugin from '@fhevm/hardhat-plugin-v3';
import hardhatToolboxViemPlugin from '@nomicfoundation/hardhat-toolbox-viem';
import { configVariable, defineConfig } from 'hardhat/config';

const solidity = {
  version: '0.8.27',
  settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'cancun' },
};

export default defineConfig({
  plugins: [hardhatToolboxViemPlugin, fhevmPlugin],
  // One compiler setting everywhere, so the bytecode under test is the bytecode that gets deployed.
  solidity: { profiles: { default: solidity, production: solidity } },
  networks: {
    hardhatMainnet: { type: 'edr-simulated', chainType: 'l1' },
    bscTestnet: {
      type: 'http',
      chainType: 'l1',
      chainId: 97,
      url: 'https://data-seed-prebsc-1-s1.bnbchain.org:8545',
      accounts: [configVariable('BSC_TESTNET_PRIVATE_KEY')],
    },
  },
});
