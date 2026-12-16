import { headers } from 'next/headers'

// Reads the per-request CSP nonce injected by proxy.js for inline JSON-LD
// scripts. Falls back to undefined outside a request context (unit tests,
// static tooling) so scripts remain renderable without a nonce.
export async function requestCspNonce() {
  try {
    return (await headers()).get('x-nonce') || undefined
  } catch {
    return undefined
  }
}
