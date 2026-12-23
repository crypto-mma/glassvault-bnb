# GlassVault

**1-Bit Verifiable Income Proof backed by Real FHEVM Payroll, on BNB Smart Chain.**

**Try it: [glassvault-bnb.vercel.app](https://glassvault-bnb.vercel.app)** (opens without a wallet) ·
Demo video: [youtu.be/nFLPFMWj63I](https://youtu.be/nFLPFMWj63I) ·
Code: [github.com/crypto-mma/glassvault-bnb](https://github.com/crypto-mma/glassvault-bnb)

A landlord asks "do you earn at least 5,000?". The employee answers with one encrypted bit, computed from the salary
payments the chain already holds. The landlord reads `true` or `false` and never sees the salary.

![The public record on the left, the verifier's one-bit answer on the right](docs/screenshots/verified-1440.png)

## Live on BSC Testnet (Chain 97)

GlassVault runs at [`0xEEBd4619d185eB9B9C944Ccf45fa0FF5647A35d9`](https://testnet.bscscan.com/address/0xEEBd4619d185eB9B9C944Ccf45fa0FF5647A35d9).

| Step                    | Result with real encryption                                     | Transaction                                                                                                              |
| ----------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Deploy                  | The code on chain matches this repository's build               | [`0x3416b321...f47c`](https://testnet.bscscan.com/tx/0x3416b3211dd83bb9dcb1a568e5ccd557a628fbdc059f4114a98543d81b8ef47c) |
| Pay the salary          | The employee decrypts 5,200 with an EIP-712 signature, in 4.0 s | [`0x389eb52d...a748`](https://testnet.bscscan.com/tx/0x389eb52df84509ad3dbb067cc5a6ec68fa609c4e0f578ec62b6563c10800a748) |
| Prove 5,000 or more     | The verifier decrypts `true`, in 3.3 s                          | [`0x1a230794...5e06`](https://testnet.bscscan.com/tx/0x1a230794ecc02607168034d601fdcce60a9949b45c6557fd3426e53a92b15e06) |
| Prove 8,000 or more     | The verifier decrypts `false`, in 2.9 s                         | [`0x26e8544d...1c0c`](https://testnet.bscscan.com/tx/0x26e8544d5f5d68391489fe608d306b263328092285920e23cb0256b9e0991c0c) |
| Read without permission | 8 of 8 attempts by the verifier and an outsider are refused     | No transaction                                                                                                           |

## Evidence for each Zama track criterion

| Criterion              | What GlassVault does                                                | Where it is in the code                                                  | Check it              |
| ---------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------ | --------------------- |
| Use case               | Proves income to one verifier, from pay that really moved           | `verifyIncomeAtLeast` (`contracts/GlassVault.sol:92`)                    | `make test`           |
| Confidentiality design | Compares encrypted pay with the threshold, giving one encrypted bit | `FHE.ge(income, threshold)` (`contracts/GlassVault.sol:111`)             | `make test`           |
| Confidentiality design | Lets only the employee and the named verifier read that bit         | `FHE.allow(result, verifier)` (`contracts/GlassVault.sol:114`)           | `make test`           |
| Confidentiality design | Refuses an outsider on all 4 encrypted values                       | `outsider-reads-everything` (`scripts/bench.ts:115`)                     | `make bench`          |
| Functionality          | Pays with ERC-7984 tokens and records the amount that moved         | `token.confidentialTransferFrom` (`contracts/GlassVault.sol:80`)         | `make test`           |
| Functionality          | Decrypts the real answer on BSC Testnet as the verifier             | `decryptWhenReady('verifier', target)` (`scripts/deploy-testnet.ts:240`) | `make deploy-testnet` |
| User experience        | Shows both views of one proof, with no wallet                       | `role="slider"` (`apps/web/src/replay/Stage.tsx:224`)                    | `make web-check`      |
| Mainnet readiness      | Uses Zama's config for chains 56 and 97, holds no funds, no admin   | `contract GlassVault is ZamaBscConfig` (`contracts/GlassVault.sol:14`)   | `make bench`          |

Results in [bench/results.json](bench/results.json): 21 contract tests pass, 5 of 5 cheating attempts fail, and a
proof costs 283,925 gas. A scan of 5,964 bytes of public data finds 0 salary amounts.

## Scope & Limitations

- **One real story so far.** The BSC Testnet run has one employer, one employee and one payslip. The employee and
  verifier accounts were temporary and their keys are gone. `make live` rechecks the contract, its state and its
  permissions, but does not decrypt these answers again.
- **Who refuses an outsider.** Zama's SDK reads the access list on chain and stops. `make live` also gets past that
  check for a stranger's address, and Zama's relayer refuses with `not_allowed_on_host_acl`.
- **The 14-person payroll was not sent to BSC Testnet.** Its gas comes from a simulation and the local stack.
- **The source is not verified on BscScan yet.** `make live` compares the code on chain with the local build.
- **The payment token is a test token.** On BSC Testnet the vault pays in `cUSDCMock`, Zama's official test token at
  `0xbD875FBC6048461f703691793049Da082CeF9e78`. It has no real value.
- **Local tests do not test the encryption.** They run Zama's real access-control and executor contracts, but the local
  stack computes on clear values. They prove the logic and the permissions.
- **Public:** addresses, payment times, number of payslips, threshold. **Hidden:** amounts, balances, the answer.
- **One bit is still information.** Two proofs with different thresholds can narrow a salary to a range. Only the
  employee can create proofs, so a verifier cannot try thresholds alone.
- **A proof names an employer address, not a company.** The verifier must know that address. The contract cannot see an
  employee who hands the money back.
- **One payroll transaction fits 14 people.** A repeat payroll for 15 exceeds the 16,777,216 gas cap.
- **Not audited.**

## Run it

Node.js 22.23.4 or later.

```sh
make setup      # once, needs network
make verify     # tests, web build, hygiene, and this README against the results. Offline
make test       # 21 contract tests
make lint       # types, ESLint, formatting
make bench      # measures again and rewrites bench/results.json
make live       # checks the deployed vault and Zama on BSC Testnet
make web-check  # drives both web modes in Chromium at 1440 px and 390 px
make web-check-live # drives the published site the same way
make dev        # opens the web app
```

`make bench` and `make live` use BSC Testnet and Zama's relayer. They send no transaction and need no key.
`make deploy-testnet` deploys a new vault and repeats the whole story. It sends transactions, paid by the test account in
`BSC_TESTNET_PRIVATE_KEY`.

## Web app

- **Replay** needs no wallet. It shows the real BSC Testnet run from `bench/results.json`: one payslip of 5,200 and two claims,
  5,000 (`VERIFIED`) and 8,000 (`DENIED`). One click reads the same proof as an outsider (`UNAUTHORIZED`).
- **BSC Testnet** pays, decrypts and proves with a browser wallet, on the deployed vault. To use another vault, copy
  `apps/web/.env.example` to `apps/web/.env` and set `VITE_GLASSVAULT_ADDRESS`. `make web-check` drives this mode
  against a local node: pay, decrypt the payslip, create both proofs, then read them as the verifier and as an outsider.

## How it works

1. The employer makes the vault an ERC-7984 operator, then calls `runPayroll` with encrypted amounts.
2. The vault moves tokens directly from employer to employee. It never holds funds.
3. The payslip stores the amount the token reports as moved. If the employer is short, that is an encrypted zero, so a
   payroll without money behind it proves nothing.
4. The employee calls `verifyIncomeAtLeast(employer, threshold, payslipCount, verifier)`.
5. The employee and that verifier can decrypt the resulting `ebool`. Nobody else can.

## Five attempts to cheat

`make bench` runs each one and stops with an error if any succeeds.

| Attempt                                                                      | Result                                    |
| ---------------------------------------------------------------------------- | ----------------------------------------- |
| An outsider decrypts the payslip, running total, balance and proof           | 4 of 4 refused                            |
| An employee claims 8,000 after earning 5,200                                 | `false`                                   |
| An employee claims 0.000001 more than the exact salary                       | `false`, while the exact salary is `true` |
| An employer with 100 runs a 9,000 payroll, then the employee claims 0.000001 | `false`                                   |
| An employee paid 1,000 here and 50,000 elsewhere claims 1,001 from here      | `false`                                   |

## Gas

| Call                                    |        Gas | Measured in             |
| --------------------------------------- | ---------: | ----------------------- |
| Deploy the vault                        |  1,348,493 | BSC Testnet             |
| Pay one employee, first payslip         |    749,841 | BSC Testnet             |
| Pay 14 employees in one transaction     |  7,401,036 | BSC Testnet simulation  |
| Create a proof                          |    283,925 | BSC Testnet             |
| Pay 14 employees again, the largest run | 13,430,017 | Local stack, higher gas |

## License

MIT. The fonts in `apps/web/src/fonts` keep their own license, see [LICENSE.txt](apps/web/src/fonts/LICENSE.txt).
