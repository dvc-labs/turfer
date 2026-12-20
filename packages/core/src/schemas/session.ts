// Whether this browser is signed in. It says nothing about any account, so
// the web app can ask before it knows who is there.
import { z } from "zod";

export const SessionState = z.strictObject({
  signed_in: z.boolean(),
});
export type SessionState = z.infer<typeof SessionState>;

// The answer to the start of a sign-in: the address at Google to go to. Only
// https: the server names the address, and the page checks it.
export const SignInStart = z.object({ url: z.url({ protocol: /^https$/ }) });

// Why sign-in sent the browser back without a session, as the code in the
// error parameter of the address. account_not_allowed: the Google account
// may not get in while registration is closed. Any other code is a failure
// on the way, such as a sign-in that took too long.
export const signInRefused = "account_not_allowed";
