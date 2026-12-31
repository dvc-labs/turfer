// The one check for every cookie of sign-in. Each cookie is __Host-turfer.*,
// with Secure, HttpOnly, SameSite=Lax and Path=/, and without Domain: a
// __Host- cookie belongs to this one host, so no other host under the same
// domain can set or read it, and a script on the page never sees it. A
// browser drops the expiry of a __Host- cookie without Secure and Path=/, so
// an ended session would stay. Every flow test of sign-in passes its answers
// through it, also for the cookies a later step adds.
import { expect } from "vitest";

interface Answer {
  headers: Record<string, unknown>;
}

export const setCookieLines = (answer: Answer): string[] => [answer.headers["set-cookie"] ?? []].flat() as string[];

// The lines of every answer, checked. A failure names the cookie, never its
// value: a log of CI is public.
export function expectHostCookies(...answers: Answer[]): string[] {
  const lines = answers.flatMap(setCookieLines);
  for (const line of lines) {
    const [pair = "", ...rest] = line.split(";").map((part) => part.trim());
    const name = pair.slice(0, pair.indexOf("="));
    const attributes = rest.map((part) => part.toLowerCase());

    expect(name, "the name of a cookie").toMatch(/^__Host-turfer\.[\w.-]+$/);
    expect(attributes, name).toEqual(expect.arrayContaining(["secure", "httponly", "samesite=lax", "path=/"]));
    expect(attributes.filter((part) => part.startsWith("domain")), name).toEqual([]);
  }
  return lines;
}
