// Unit tests with step-coverage.setup.ts: see scripts/archive/step-coverage.ts.
import { defineConfig, mergeConfig } from 'vitest/config';
import base from '../../vite.config';

export default mergeConfig(base, defineConfig({ test: { setupFiles: ['tests/setup.ts', 'scripts/archive/step-coverage.setup.ts'] } }));
