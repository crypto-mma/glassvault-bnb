.PHONY: setup test lint hygiene bench live deploy-testnet web verify web-check web-check-live dev

LOCAL_RUN := npx hardhat run --no-compile

setup: ## Install dependencies and the Solidity compiler (needs network, run once)
	npm ci
	npx hardhat build

test: ## Contract tests, offline after setup
	npx hardhat test

lint: ## Types, ESLint and formatting
	npx tsc --noEmit
	npx tsc --noEmit -p apps/web
	npx eslint .
	npx prettier --check .

hygiene: ## No em or en dashes, home paths, personal identifiers or secrets
	node scripts/hygiene.ts

web: ## Type check and build the web app
	npm run build --workspace apps/web

verify: test web hygiene ## Tests, web build, hygiene, and results.json against the contract, README and web app. Offline
	$(LOCAL_RUN) scripts/check-results.ts

bench: ## Measure again and write bench/results.json. Uses BSC Testnet and Zama's relayer, sends no transaction
	npx hardhat build
	ZAMA_SDK_TELEMETRY=off $(LOCAL_RUN) scripts/bench.ts

live: ## Check the deployed vault and Zama on BSC Testnet. Sends no transaction
	npx hardhat build
	ZAMA_SDK_TELEMETRY=off $(LOCAL_RUN) scripts/live-check.ts

deploy-testnet: ## Deploy to BSC Testnet and run the whole story. SENDS TRANSACTIONS paid by BSC_TESTNET_PRIVATE_KEY
	npx hardhat build
	@ZAMA_SDK_TELEMETRY=off $(LOCAL_RUN) scripts/deploy-testnet.ts

web-check: ## Drive both modes in Chromium at 1440 px and 390 px and save docs/screenshots
	npx hardhat build
	npx playwright-core install chromium-headless-shell
	ZAMA_SDK_TELEMETRY=off $(LOCAL_RUN) scripts/web-check.ts

web-check-live: ## The same replay check against the published site
	npx hardhat build
	npx playwright-core install chromium-headless-shell
	WEB_URL=https://glassvault-bnb.vercel.app/ $(LOCAL_RUN) scripts/web-check.ts

dev: ## Web app with hot reload
	npm run dev --workspace apps/web
