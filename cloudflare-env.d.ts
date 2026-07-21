// Minimal local declarations for type-checking. Cloudflare injects the concrete
// runtime types and bindings when the Worker is built/deployed.
type Fetcher = { fetch(input: Request | string, init?: RequestInit): Promise<Response> };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type D1Database = any;

declare module "cloudflare:workers" {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  export const env: Record<string, any>;
}
