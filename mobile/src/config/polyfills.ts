import { getRandomValues } from 'expo-crypto';

// Hermes may not provide a secure random generator, and newId() relies on one.
const g = globalThis as { crypto?: { getRandomValues?: unknown } };
if (!g.crypto?.getRandomValues) {
  (g as { crypto: unknown }).crypto = { ...(g.crypto ?? {}), getRandomValues };
}
