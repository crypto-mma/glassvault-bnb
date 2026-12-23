/**
 * Drives the web app in Chromium at 1440 px and 390 px and saves docs/screenshots.
 *
 * Replay: every number and transaction link must equal bench/results.json, and every role must see what the ACL allows.
 * Live: an employer pays, an employee decrypts and proves, a verifier reads one bit and an outsider is refused. This
 * runs against a local Hardhat node with Zama's clear-value stack, so it checks the app and not the encryption.
 *
 * With WEB_URL set, only the replay runs, against that published site.
 */
import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

import { MemoryStorage, ZamaSDK, cleartext } from '@zama-fhe/sdk';
import { createConfig } from '@zama-fhe/sdk/viem';
import { type Browser, type Page, chromium } from 'playwright-core';
import { type Abi, type Address, type Hex, createPublicClient, createWalletClient, formatUnits, http } from 'viem';
import { hardhat } from 'viem/chains';
import { build, preview } from 'vite';

import { localZamaChain } from '../apps/web/src/live/localChain.js';
import results from '../bench/results.json' with { type: 'json' };
import { SALARY, THRESHOLDS, USD } from '../support/scenario.js';

const root = new URL('../', import.meta.url);
const path = (relative: string) => fileURLToPath(new URL(relative, root));
const webRoot = path('apps/web');
const sizes = { 1440: { width: 1440, height: 900 }, 390: { width: 390, height: 844 } };
const { bscTestnet, local } = results;
const usd = (units: bigint | string) =>
  Number(formatUnits(BigInt(units), 6)).toLocaleString('en-US', { maximumFractionDigits: 6 });

async function serve(outDir: string, env: Record<string, string>) {
  Object.assign(process.env, env); // Vite reads VITE_ variables from here
  await build({ root: webRoot, logLevel: 'error', build: { outDir, emptyOutDir: true } });
  const server = await preview({ root: webRoot, logLevel: 'error', build: { outDir }, preview: { port: 0 } });
  const url = server.resolvedUrls?.local[0];
  assert.ok(url, 'the preview server has no URL');
  return url;
}

/** Opens a page that fails the check on any script error, console error or sideways scroll. */
async function openPage(
  browser: Browser,
  url: string,
  size: keyof typeof sizes,
  wallet?: { rpc: string; as: Address },
) {
  const page = await browser.newPage({ viewport: sizes[size] });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  if (wallet) {
    // tsx wraps named functions in __name(), which only exists in Node.
    await page.addInitScript('globalThis.__name = (fn) => fn');
    await page.addInitScript(injectWallet, wallet);
  }
  await page.goto(url);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const finish = async (screenshot?: string) => {
    const fonts = await page.evaluate(() =>
      [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family),
    );
    for (const family of ['Space Grotesk', 'IBM Plex Mono'])
      assert.ok(
        fonts.some((loaded) => loaded.replaceAll('"', '') === family),
        `${family} did not load`,
      );
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 0, `${size} px page scrolls sideways by ${overflow} px`);
    assert.deepEqual(errors, []);
    if (screenshot) await page.screenshot({ path: path(`docs/screenshots/${screenshot}.png`), fullPage: true });
  };
  return { page, errors, finish };
}

/** Runs in the page: an EIP-1193 wallet that approves everything, backed by the node's unlocked accounts. */
function injectWallet({ rpc, as }: { rpc: string; as: Address }) {
  const request = async ({ method, params = [] }: { method: string; params?: unknown[] }) => {
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [as];
    const response = await fetch(rpc, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    const { result, error } = (await response.json()) as {
      result?: unknown;
      error?: { code: number; message: string };
    };
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    return result;
  };
  Object.assign(window, { ethereum: { request, on: () => undefined, removeListener: () => undefined } });
}

const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
const shot = (page: Page, name: string) =>
  page.screenshot({ path: path(`docs/screenshots/${name}.png`), animations: 'disabled' });

async function checkReplay(browser: Browser, url: string, size: keyof typeof sizes) {
  const { page, finish } = await openPage(browser, url, size);
  const { payslip, proofs, transactions, vault, token } = bscTestnet;
  const verdicts = { true: 'VERIFIED', false: 'DENIED' };
  const stage = page.locator('.stage');
  const publicSide = stage.locator('.public');
  const xraySide = stage.locator('.xray');
  const verdict = xraySide.getByTestId('verdict');
  const panel = page.getByRole('tabpanel');
  const view = (name: string) => press(page, name);

  const evidence = await page.locator('.evidence').innerText();
  const gas = transactions.verifyIncomeAtLeast1.gas.toLocaleString('en-US');
  for (const value of [gas, '21 / 21', '5 / 5', 'Live on BSC Testnet (Chain 97)'])
    assert.ok(evidence.includes(value), `the evidence row lacks ${value}`);
  assert.doesNotMatch(await page.locator('body').innerText(), /not deployed|simulated/i);
  const scan = 'https://testnet.bscscan.com';
  assert.equal(await page.locator('.evidence a').getAttribute('href'), `${scan}/address/${vault}`);
  const linked = await page
    .getByTestId('transactions')
    .locator('a')
    .evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href));
  const { deploy, runPayroll, verifyIncomeAtLeast1, verifyIncomeAtLeast2 } = transactions;
  assert.deepEqual(
    linked,
    [deploy, runPayroll, verifyIncomeAtLeast1, verifyIncomeAtLeast2].map(({ hash }) => `${scan}/tx/${hash}`),
  );
  const footer = await page.locator('footer').innerText();
  for (const value of ['cUSDCMock', 'test token', token, vault])
    assert.ok(footer.includes(value), `the footer lacks ${value}`);

  // The verifier's one bit, for the claim that holds and the claim that does not.
  await shot(page, `verified-${size}`);
  const other = [proofs[1], proofs[0]];
  for (const [i, proof] of proofs.entries()) {
    assert.equal(await verdict.innerText(), verdicts[String(proof.verifierDecrypts) as 'true' | 'false']);
    const text = await stage.innerText();
    assert.ok(text.includes(`${usd(proof.threshold)} cUSDC`));
    assert.ok(!text.includes(usd(payslip.employeeDecrypts)), 'the stage shows the salary');
    if (i === 1) await shot(page, `denied-${size}`);
    const flip = i === 0 ? 'Try a false claim' : 'Back to the true claim';
    await xraySide.getByRole('button', { name: `${flip}: ≥ ${usd(other[i].threshold)}` }).click();
  }

  // One click turns the verifier into an outsider, who gets nothing for either claim.
  await press(page, 'Read it as an outsider');
  assert.equal(await verdict.innerText(), 'UNAUTHORIZED');
  assert.doesNotMatch(await xraySide.innerText(), /\b(true|false)\b/);
  await shot(page, `outsider-${size}`);
  await press(page, 'Back to the verifier');

  await view('Public BscScan');
  const [ink, fill] = await page.getByRole('button', { name: 'Public BscScan', exact: true }).evaluate((button) => {
    const { color, backgroundColor } = getComputedStyle(button);
    return [color, backgroundColor];
  });
  assert.notEqual(ink, fill, 'the selected view is unreadable under the pointer');
  const seen = await publicSide.innerText();
  assert.match(seen, /HIDDEN \(0 bytes exposed\)/);
  assert.equal(seen.replace(/\s/g, '').includes(bscTestnet.proofs[0].resultHandle), true);
  assert.doesNotMatch(seen, /VERIFIED|DENIED/);
  assert.equal(await xraySide.getAttribute('inert'), '');
  await shot(page, `public-${size}`);
  await publicSide.getByRole('button', { name: /Try a false claim/ }).click();
  assert.ok((await publicSide.innerText()).replace(/\s/g, '').includes(bscTestnet.proofs[1].resultHandle));
  await publicSide.getByRole('button', { name: /Back to the true claim/ }).click();
  await view('Verifier X-Ray');
  assert.equal(await publicSide.getAttribute('inert'), '');

  const slider = page.getByRole('slider');
  if (size === 1440) {
    await view('50:50');
    await slider.press('ArrowLeft');
    assert.equal(await slider.getAttribute('aria-valuenow'), '40');
    await slider.press('End');
    assert.equal(await slider.getAttribute('aria-valuenow'), '100');
    const box = await stage.boundingBox();
    assert.ok(box);
    const y = box.y + box.height / 2;
    await slider.hover(); // waits until the handle has stopped moving
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.55, y, { steps: 8 });
    await page.mouse.up();
    assert.equal(await slider.getAttribute('aria-valuenow'), '50', 'a released drag snaps to 50:50');
  } else {
    assert.equal(await slider.count(), 0, 'narrow screens have no divider');
  }

  await press(page, 'Encrypt and pay');
  assert.ok((await panel.innerText()).replace(/\s/g, '').includes(bscTestnet.payslip.amountHandle));
  await page.getByRole('tab', { name: 'Employer' }).press('ArrowRight');
  const salary = usd(payslip.employeeDecrypts);
  assert.ok(!(await panel.innerText()).includes(salary), 'the payslip is open before it is decrypted');
  await press(page, 'Decrypt my payslip');
  assert.ok((await panel.innerText()).includes(salary));
  await page.getByRole('tab', { name: 'Verifier' }).click();
  assert.equal(await panel.getByTestId('verdict').innerText(), 'VERIFIED');
  assert.ok(!(await panel.innerText()).includes(salary), 'the verifier sees the salary');

  for (const { id, observed } of local.reverseVerification) {
    assert.equal(await page.locator(`[data-check="${id}"] td`).last().innerText(), observed);
  }
  const bars = page.locator('.bars button');
  assert.equal(await bars.count(), local.maxEmployeesPerPayroll);
  // Focusing a bar scrolls the page, and a pointer left over the chart would then select another bar.
  await page.mouse.move(0, 0);
  for (const i of [0, local.maxEmployeesPerPayroll - 1]) {
    await bars.nth(i).focus();
    const gas = local.batches[i].repeat?.gas.toLocaleString('en-US');
    assert.equal(await page.getByTestId('gas-readout').innerText(), gas);
  }
  await finish(`page-${size}`);

  await page.getByRole('button', { name: /^Connect wallet/ }).click();
  await page.getByRole('heading', { name: 'BNB Smart Chain Testnet' }).waitFor();
  assert.equal(await page.locator('.account a').getAttribute('href'), `${scan}/address/${vault}`);
  await finish(`live-chain-97-${size}`);
  await press(page, 'Back to the replay');
  await stage.waitFor();
  await page.close();

  const shared = await openPage(browser, `${url}?claim=false&view=public&role=verifier`, size);
  assert.equal(await shared.page.locator('.stage').getAttribute('data-shown'), 'public');
  assert.equal(await shared.page.getByRole('tabpanel').getByTestId('verdict').innerText(), 'DENIED');
  await shared.finish();
  await shared.page.close();
  console.log(`PASS  replay at ${size} px: both claims, outsider, 3 roles, 5 attempts, gas chart, linked state`);
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer().once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => {
        if (address && typeof address === 'object') resolve(address.port);
        else reject(new Error('no free port'));
      });
    });
  });

async function startNode(port: number) {
  const node = spawn('npx', ['hardhat', 'node', '--port', String(port)], { cwd: path('.'), detached: true });
  let log = '';
  for (const stream of [node.stdout, node.stderr]) stream.on('data', (chunk: Buffer) => (log += chunk.toString()));
  const client = createPublicClient({ chain: hardhat, transport: http(`http://127.0.0.1:${port}`) });
  for (let i = 0; i < 120; i += 1) {
    if (node.exitCode !== null) break;
    // The Zama contracts are installed after the port opens, so wait for them as well.
    const code = await client.getCode({ address: localZamaChain.aclContractAddress }).catch(() => undefined);
    if (code) return { node, client };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  stopNode(node);
  throw new Error(`the Hardhat node did not start:\n${log.slice(-2000)}`);
}

function stopNode(node: ChildProcess) {
  if (node.pid && node.exitCode === null) process.kill(-node.pid); // npx starts a child, so stop the group
}

async function deploy(rpc: string, client: Awaited<ReturnType<typeof startNode>>['client'], employer: Address) {
  const wallet = createWalletClient({ account: employer, chain: hardhat, transport: http(rpc) });
  const deployContract = async (file: string, name: string, args: unknown[]) => {
    const { abi, bytecode } = JSON.parse(await readFile(path(`artifacts/contracts/${file}/${name}.json`), 'utf8')) as {
      abi: Abi;
      bytecode: Hex;
    };
    const { contractAddress } = await client.waitForTransactionReceipt({
      hash: await wallet.deployContract({ abi, bytecode, args }),
    });
    assert.ok(contractAddress, `${name} was not deployed`);
    return { abi, address: contractAddress };
  };
  const token = await deployContract('test/TestConfidentialUSD.sol', 'TestConfidentialUSD', []);
  const vault = await deployContract('GlassVault.sol', 'GlassVault', [token.address]);

  // The local token has no public faucet with clear amounts, so the employer is funded here.
  const zamaChain = { ...localZamaChain, network: rpc };
  const sdk = new ZamaSDK(
    createConfig({
      chains: [zamaChain],
      publicClient: client,
      walletClient: wallet,
      storage: new MemoryStorage(),
      relayers: { [zamaChain.id]: cleartext() },
      telemetry: 'off',
    }),
  );
  const { encryptedValues, inputProof } = await sdk.encrypt({
    values: [{ type: 'euint64', value: 100_000n * USD }],
    contractAddress: token.address,
    userAddress: employer,
  });
  const hash = await wallet.writeContract({
    ...token,
    functionName: 'mint',
    args: [employer, encryptedValues[0], inputProof],
  });
  await client.waitForTransactionReceipt({ hash });
  sdk.dispose();
  return vault.address;
}

async function checkLive(browser: Browser, url: string, rpc: string, accounts: readonly Address[]) {
  const [employer, employee, verifier, outsider] = accounts;
  const open = async (as: Address, query: string, size: keyof typeof sizes = 1440) => {
    const opened = await openPage(browser, `${url}?${query}`, size, { rpc, as });
    await press(opened.page, 'Connect wallet');
    await opened.page
      .getByTestId('account')
      .waitFor({ timeout: 15_000 })
      .catch(async (cause: unknown) => {
        const text = await opened.page.locator('main').innerText();
        throw new Error(`the wallet did not connect: ${text}\n${opened.errors.join('\n')}`, { cause });
      });
    return opened;
  };

  const pay = await open(employer, 'mode=live');
  await press(pay.page, 'Allow for 30 days');
  await pay.page.getByLabel('Employee 1 address').fill(employee);
  await pay.page.getByLabel('Amount in cUSDC').fill(formatUnits(SALARY, 6));
  await press(pay.page, 'Encrypt and pay');
  await pay.page.getByText('Paid. Employees can open').waitFor();
  await press(pay.page, 'Show my balance');
  await pay.page.getByText(`Your confidential balance is ${usd(100_000n * USD - SALARY)} cUSDC.`).waitFor();
  await pay.finish('live-employer-1440');

  const earn = await open(employee, `employer=${employer}`);
  await press(earn.page, 'Find payslips');
  await press(earn.page, 'Decrypt my amounts');
  await earn.page.getByRole('cell', { name: usd(SALARY) }).waitFor();
  await earn.page.getByLabel('Verifier address').fill(verifier);
  for (const [id, threshold] of THRESHOLDS.entries()) {
    await earn.page.getByLabel('Minimum in cUSDC').fill(usd(threshold));
    await press(earn.page, 'Create the proof');
    await earn.page.getByText(`Proof ${id} is ready.`).waitFor();
  }
  await earn.finish('live-employee-1440');

  const read = async (as: Address, proof: number, expected: string, size: keyof typeof sizes, screenshot?: string) => {
    const { page, finish } = await open(as, `proof=${proof}`, size);
    await press(page, 'Read the answer');
    assert.equal(await page.getByTestId('verdict').innerText(), expected);
    await finish(screenshot);
    await page.close();
  };
  await read(verifier, 0, 'VERIFIED', 1440, 'live-verifier-1440');
  await read(verifier, 0, 'VERIFIED', 390, 'live-verifier-390');
  await read(verifier, 1, 'DENIED', 1440);
  await read(outsider, 0, 'UNAUTHORIZED', 1440, 'live-outsider-1440');
  console.log('PASS  live app: paid, own payslip decrypted, VERIFIED, DENIED, outsider UNAUTHORIZED');
}

async function main() {
  await mkdir(path('docs/screenshots'), { recursive: true });
  const browser = await chromium.launch();
  const published = process.env.WEB_URL;
  if (published) {
    await Promise.all([checkReplay(browser, published, 1440), checkReplay(browser, published, 390)]);
    await browser.close();
    return;
  }
  const port = await freePort();
  const { node, client } = await startNode(port);
  try {
    const rpc = `http://127.0.0.1:${port}`;
    const accounts = await createWalletClient({ chain: hardhat, transport: http(rpc) }).getAddresses();
    const [replayUrl, vault] = await Promise.all([
      serve('dist', { VITE_GLASSVAULT_ADDRESS: '', VITE_CHAIN_ID: '97', VITE_RPC_URL: '' }),
      deploy(rpc, client, accounts[0]),
    ]);
    // Both builds read process.env, so the second one waits for the first.
    const live = async () => {
      const liveUrl = await serve(path('tmp/web-local'), {
        VITE_GLASSVAULT_ADDRESS: vault,
        VITE_CHAIN_ID: String(hardhat.id),
        VITE_RPC_URL: rpc,
      });
      await checkLive(browser, liveUrl, rpc, accounts);
    };
    await Promise.all([checkReplay(browser, replayUrl, 1440), checkReplay(browser, replayUrl, 390), live()]);
  } finally {
    stopNode(node);
    await browser.close();
  }
}

// The preview servers and the SDK keep handles open, so the script has to exit by itself either way.
main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  },
);
