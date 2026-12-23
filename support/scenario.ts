/** One story, used by the local bench, the BSC Testnet run, its simulation and the web app. */
export const USD = 1_000_000n; // 6 decimals, like cUSDCMock

/** The one payslip in the story. */
export const SALARY = 5_200n * USD;

/** Minimums the employee proves against. The payslip meets the first and not the second. */
export const THRESHOLDS = [5_000n * USD, 8_000n * USD];
