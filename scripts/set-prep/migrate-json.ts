/**
 * Reads a JSON file (the path given), writes it to stdout with every game state in today's shape (migrateTree, src/core/migrateState.ts).
 * Used by scripts/bug-report-state.mjs: a report from a build before the run/turn flags (2026-12-02) decodes into the
 * new shape, so it can become a fixture as it is.
 */
import { readFileSync } from 'node:fs';
import { migrateTree } from '../../src/core/migrateState';

process.stdout.write(JSON.stringify(migrateTree(JSON.parse(readFileSync(process.argv[2], 'utf8'))), null, 2) + '\n');
