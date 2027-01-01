// Registering, at /app/register, for a visitor (Beslissingen 2027-01-01):
// an e-mail address, a password that can be shown, the language of the
// mails, and the two yes of step 4.1, 13 years or older and the terms, each
// a box ticked on purpose. Registering with Google stands beside it and
// needs only the two boxes; it takes the language of the mails along.
// Sign-in leads here with "Nog geen account?".
//
// The server answers every address the same (api/client.md, part 6), so the
// screen says only what comes next, never "account made" or "this address
// is known". The form checks its fields with the schemas the server uses,
// before it sends. A password is never sent again by itself: every try
// counts towards a limit (step 4.3). What an answer means comes from the one
// table (outcome.ts), in the words of this screen.
//
// A registration with a password gives no session, so it tells the other
// tabs nothing; registering with Google starts a sign-in, and does
// (sign-in.ts).
//
// DIFFERENT ON PURPOSE, do not align with the other screens: the form locks
// while a registration is on its way (setSending in form.ts), the password
// is emptied and hidden when the page is left (field.ts), and a refusal of
// the password that arrives after Back lands at the emptied field, which
// opens with the keyboard in it. Each answers a review of turfer#117 and a
// choice of Beslissingen 2027-01-01; tests/web/register.test.ts pins them,
// and tests/web/controls.test.ts that a shown password is hidden again.
import { EmailAddress, type Locale, Password, type SignInRequest, locales, ruleOf } from "@turfer/core";
import type { Key, Translator } from "@turfer/i18n";
import { appAddress } from "./addresses.ts";
import { type Client, failureOf } from "./api.ts";
import { button, oneAtATime } from "./components/button.ts";
import { check } from "./components/check.ts";
import { choiceGroup } from "./components/choice-group.ts";
import { field } from "./components/field.ts";
import { form, formWide } from "./components/form.ts";
import { type PageOptions, renderPage } from "./components/page.ts";
import type { Still } from "./components/router.ts";
import { text } from "./components/text.ts";
import { outcomeOf } from "./outcome.ts";

type T = Translator["t"];

export interface RegistrationDeps {
  // The registration itself, through the client of the app.
  client: Pick<Client, "signUp">;
  // The language of the mails, prefilled from the browser.
  locale: Locale;
  // Starts registering with Google with the two yes, and follows it there,
  // unless the screen was left by then. Fails when the start does.
  startGoogle: (agreement: Pick<SignInRequest, "accepted_terms" | "at_least_13" | "locale">) => Promise<void>;
  // Says that the start with Google did not work, as sign-in does.
  startFailed: () => void;
  // The frame of a visitor: in the header the way to sign in.
  frame: Pick<PageOptions, "account" | "onThemeChosen">;
}

// What a refused registration says at the password.
const atPassword: Partial<Record<string, Key>> = {
  password_breached: "register.breached",
  password_too_short: "register.tooShort",
  password_too_long: "register.tooLong",
};

export function showRegistration(t: T, still: Still, deps: RegistrationDeps): void {
  document.title = t("register.title");
  const email = field({ label: t("register.email"), name: "email", type: "email", autocomplete: "email" });
  const password = field({
    label: t("register.password"),
    name: "password",
    type: "password",
    autocomplete: "new-password",
    hint: t("register.passwordHint"),
    reveal: { show: t("register.show"), hide: t("register.hide") },
  });
  let locale = deps.locale;
  const language = choiceGroup<Locale>({
    legend: t("register.language"),
    legendShown: true,
    name: "locale",
    look: "grid",
    options: locales.map((value) => ({ value, label: t(`languages.${value}`) })),
    value: locale,
    onChange: (chosen) => {
      locale = chosen;
    },
  });
  const boxes = [
    check({ label: t("signIn.atLeast13"), name: "at-least-13", onChange: (ticked) => ticked && boxes[0]?.setError(null) }),
    check({ label: t("signIn.acceptTerms"), name: "accepted-terms", onChange: (ticked) => ticked && boxes[1]?.setError(null) }),
  ];

  // Both boxes, each said where it is missing: needed by either way.
  const ticked = () => {
    for (const box of boxes) box.setError(box.input.checked ? null : t("signIn.tickThis"));
    return boxes.every((box) => box.input.checked);
  };

  const registration = form({
    name: t("register.heading"),
    // The address and the password side by side on a wide screen; the
    // language and each box on a row of their own, so that a box never
    // stands beside the choice of a language.
    children: [email.root, password.root, formWide(language), ...boxes.map((box) => formWide(box.root))],
    actions: [],
    onSubmit: () => void send(),
  });
  const submit = button({ label: t("register.submit"), type: "submit", form: registration.root });
  const google = button({ label: t("register.google"), kind: "secondary", onClick: () => startGoogle() });
  // One at a time, from either button: a registration and a start with
  // Google never both leave (oneAtATime in button.ts).
  const starts = oneAtATime(submit, google);

  // The fields as the server will check them, with its own schemas. An
  // address never holds a space, so the ones around it go; a password stays
  // exactly as it is typed.
  const checked = () => {
    const address = email.input.value.trim();
    email.setError(EmailAddress.safeParse(address).success ? null : t("register.emailWrong"));
    const rule = Password.safeParse(password.input.value).error?.issues.map(ruleOf)[0];
    password.setError(rule === "password_too_short" ? t("register.tooShort") : rule === "password_too_long" ? t("register.tooLong") : null);
    const boxesTicked = ticked();
    const fieldsRight = EmailAddress.safeParse(address).success && rule === undefined;
    if (!fieldsRight) registration.showWrong(t("form.check"));
    else if (!boxesTicked) registration.showWrong(t("signIn.tickBoth"));
    return fieldsRight && boxesTicked ? address : null;
  };

  const send = async () => {
    const address = checked();
    if (address === null || !starts.start(submit)) return;
    registration.setError(null);
    // What is sent is what stands on the screen until the answer comes
    // (Beslissingen 2027-01-01).
    registration.setSending(true);
    try {
      await deps.client.signUp({ email: address, password: password.input.value, locale, accepted_terms: true, at_least_13: true });
    } catch (error) {
      if (!still()) return;
      registration.setSending(false);
      starts.failed();
      refused(failureOf(error));
      return;
    }
    if (!still()) return;
    // What comes next, the same for every address: the form makes way.
    renderPage(t, {
      title: { text: t("register.heading") },
      content: [text(t("register.sent"))],
      mainAction: { label: t("register.toSignIn"), href: appAddress },
      ...deps.frame,
    });
    // The form is gone, and the keyboard with it: it starts at what comes
    // next, as on every screen that opens, so that a screen reader reads it.
    document.getElementById("main")?.focus();
  };

  // Each code in its own words, and what was typed stays.
  const refused = (code: ReturnType<typeof failureOf>) => {
    const outcome = outcomeOf(code);
    const said = atPassword[code];
    if (said) {
      password.setError(t(said));
      registration.showWrong(t("form.check"));
      return;
    }
    const words: Key =
      outcome === "unsure"
        ? "register.unsure"
        : outcome === "updated"
          ? "app.outdated"
          : code === "password_check_unavailable"
            ? "register.checkUnavailable"
            : code === "server_busy"
              ? "register.busy"
              : "register.refused";
    registration.setError(t(words), outcome);
  };

  const startGoogle = () => {
    email.setError(null);
    password.setError(null);
    if (!ticked()) {
      registration.showWrong(t("signIn.tickBoth"));
      return;
    }
    registration.setError(null);
    if (!starts.start(google)) return;
    // With the language of the mails, which holds for both ways (the first
    // external review of turfer#117).
    deps.startGoogle({ accepted_terms: true, at_least_13: true, locale }).then(
      () => starts.left(),
      () => {
        if (!still()) return;
        starts.failed();
        deps.startFailed();
      },
    );
  };

  renderPage(t, {
    title: { text: t("register.heading") },
    content: [registration.root],
    mainAction: { button: submit, beside: google },
    ...deps.frame,
  });
}
