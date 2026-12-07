import js from '@eslint/js';
import tseslint from 'typescript-eslint';

// Explicit runtime globals; keep no-undef and other recommended rules enabled.
const readonly = names => Object.fromEntries(names.split(' ').map(name => [name, 'readonly']));
const web = readonly('URL URLSearchParams Headers Request Response fetch AbortSignal AbortController TextEncoder TextDecoder atob btoa console crypto setTimeout clearTimeout setInterval clearInterval');
const browser = { ...web, ...readonly('window document navigator location HTMLElement HTMLButtonElement HTMLInputElement HTMLImageElement Element Node Event CustomEvent FormData ResizeObserver IntersectionObserver PerformanceObserver performance innerWidth innerHeight requestAnimationFrame cancelAnimationFrame getComputedStyle localStorage sessionStorage') };
const node = { ...web, ...readonly('process Buffer global __dirname __filename module exports require') };

export default tseslint.config(
  { ignores: ['dist/', 'work/', 'playwright-report/', 'test-results/', 'src/types/database.ts', 'supabase/functions/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ['src/**/*.ts', 'tests/**/*.ts'], rules: { '@typescript-eslint/no-explicit-any': 'off' } },
  { files: ['script.js', 'hero-slideshow.js'], languageOptions: { globals: browser } },
  { files: ['netlify/functions/**/*.mjs', 'scripts/**/*.mjs', 'docs/verification-scripts/**/*.mjs'], languageOptions: { globals: node } },
  // Playwright audit callbacks execute in a browser, not in the Node host.
  { files: ['scripts/hilltop-ux-audit.mjs', 'scripts/hilltop-ux-listing-audit.mjs', 'docs/verification-scripts/modal-audit.mjs', 'docs/verification-scripts/performance-audit.mjs'], languageOptions: { globals: { ...node, ...browser } } },
  { files: ['scripts/**/*.cjs'], languageOptions: { sourceType: 'commonjs', globals: node }, rules: { '@typescript-eslint/no-require-imports': 'off' } }
);
