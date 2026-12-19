/**
 * Cookie serialization for factory-migrated routes — byte-exact replica of
 * what Express `res.cookie()` / `res.clearCookie()` produced pre-migration
 * (the `cookie` package v0.7 serialization order: Max-Age, Domain, Path,
 * Expires, HttpOnly, Secure, SameSite). Token values are JWT/opaque ASCII —
 * encodeURIComponent is identity on them, matching the default encoder.
 *
 * Multiple Set-Cookie headers are written as a header array — node supports
 * it natively on ServerResponse.
 */

import type { ServerResponse } from "node:http";

export interface CookieOptions {
  maxAgeMs?: number;
  path?: string;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: "lax" | "strict" | "none";
}

export function serializeCookie(name: string, value: string, opts: CookieOptions = {}): string {
  let str = `${name}=${encodeURIComponent(value)}`;
  if (opts.maxAgeMs !== undefined) {
    str += `; Max-Age=${Math.floor(opts.maxAgeMs / 1000)}`;
  }
  if (opts.path) str += `; Path=${opts.path}`;
  if (opts.maxAgeMs !== undefined) {
    str += `; Expires=${new Date(Date.now() + opts.maxAgeMs).toUTCString()}`;
  }
  if (opts.httpOnly) str += "; HttpOnly";
  if (opts.secure) str += "; Secure";
  if (opts.sameSite) str += `; SameSite=${opts.sameSite[0]!.toUpperCase()}${opts.sameSite.slice(1)}`;
  return str;
}

/** Express res.clearCookie equivalent: empty value, expires epoch, path only. */
export function serializeClearCookie(name: string, path: string): string {
  return `${name}=; Path=${path}; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}

/** Append one or more Set-Cookie headers preserving any already set. */
export function appendSetCookie(res: ServerResponse, cookies: string[]): void {
  const existing = res.getHeader("set-cookie");
  const arr: string[] = Array.isArray(existing)
    ? (existing as string[])
    : existing !== undefined
      ? [String(existing)]
      : [];
  res.setHeader("set-cookie", [...arr, ...cookies]);
}

export interface TokenSet {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
}

/**
 * Exact replica of auth-session.service `setAuthCookies` — the legacy wrote
 * THREE headers: expired access (clear), new access, new refresh. secure only
 * in production.
 */
export function authCookies(tokens: TokenSet, secure: boolean): string[] {
  const out = [serializeClearCookie("access_token", "/")];
  out.push(
    serializeCookie("access_token", tokens.access_token, {
      httpOnly: true,
      secure,
      sameSite: "lax",
      maxAgeMs: tokens.expires_in * 1000,
      path: "/",
    }),
  );
  if (tokens.refresh_token) {
    out.push(
      serializeCookie("refresh_token", tokens.refresh_token, {
        httpOnly: true,
        secure,
        sameSite: "lax",
        maxAgeMs: 24 * 60 * 60 * 1000,
        path: "/api/v1/auth/refresh",
      }),
    );
  }
  return out;
}
