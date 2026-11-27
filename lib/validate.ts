export class InputError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
export function fail(message: string, status = 400): never {
  throw new InputError(message, status);
}
export function value(x: unknown, label: string, max = 120) {
  if (typeof x !== "string" || !x.trim() || x.trim().length > max)
    fail("Enter a valid " + label + ".");
  return x.trim();
}
export function uuid(x: unknown) {
  const s = value(x, "record");
  if (
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(s)
  )
    fail("Choose a valid record.");
  return s;
}
export function integer(x: unknown, min: number, max: number, label: string) {
  if (typeof x !== "number" || !Number.isSafeInteger(x) || x < min || x > max)
    fail("Enter a valid " + label + ".");
  return x;
}
export function date(x: unknown) {
  const s = value(x, "order date");
  const d = new Date(s + "T12:00:00Z");
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(s) ||
    !Number.isFinite(d.getTime()) ||
    d.toISOString().slice(0, 10) !== s
  )
    fail("Enter a valid order date.");
  return s;
}
export function website(x: unknown) {
  if (x === "" || x == null) return "";
  const s = value(x, "website", 2048);
  try {
    if (["https:", "http:"].includes(new URL(s).protocol)) return s;
  } catch {}
  return fail("Enter a website starting with https:// or http://.");
}
export function record(x: unknown): Record<string, unknown> {
  if (!x || typeof x !== "object" || Array.isArray(x)) fail("Invalid request.");
  return x as Record<string, unknown>;
}
export function oneOf<T extends string>(x: unknown, choices: readonly T[]): T {
  if (!choices.includes(x as T)) fail("Choose a valid option.");
  return x as T;
}
