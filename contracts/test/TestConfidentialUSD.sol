// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {FHE, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";

/// @dev Local test token: the real OpenZeppelin ERC-7984 implementation plus an open faucet.
/// BSC Testnet deployments use Zama's official cUSDCMock instead.
contract TestConfidentialUSD is ZamaBscConfig, ERC7984 {
    constructor() ERC7984("Test Confidential USD", "tcUSD", "") {}

    function mint(address to, externalEuint64 amount, bytes calldata inputProof) external {
        _mint(to, FHE.fromExternal(amount, inputProof));
    }
}
