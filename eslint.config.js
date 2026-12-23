import eslint from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const typescriptFiles = [
  'hardhat.config.ts',
  'scripts/**/*.ts',
  'support/**/*.ts',
  'test/**/*.ts',
  'apps/web/vite.config.ts',
  'apps/web/src/**/*.{ts,tsx}',
];

export default [
  {
    ignores: ['artifacts/**', 'cache/**', '**/dist/**', '**/tmp/**', '**/node_modules/**', '**/*.js'],
  },
  { ...eslint.configs.recommended, files: typescriptFiles },
  ...tseslint.configs.strictTypeChecked.map((config) => ({ ...config, files: typescriptFiles })),
  ...tseslint.configs.stylisticTypeChecked.map((config) => ({ ...config, files: typescriptFiles })),
  {
    files: typescriptFiles,
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      'no-undef': 'off',
      'no-unused-vars': 'off',
      '@typescript-eslint/consistent-type-definitions': 'off',
      // Reports print counts and sizes. The non-strict preset allows these too.
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true, allowBoolean: true }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
    },
  },
  { ...reactHooks.configs.flat.recommended, files: ['apps/web/src/**/*.{ts,tsx}'] },
];
