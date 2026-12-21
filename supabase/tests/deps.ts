/**
 * These tests run from mobile/, which has the only node_modules folder. Node
 * looks for packages next to the importing file, so they are named by path here.
 */
export { PGlite, type Transaction } from '../../mobile/node_modules/@electric-sql/pglite/dist/index.js';
export { afterAll, beforeAll, describe, expect, it, vi } from '../../mobile/node_modules/vitest/dist/index.js';
