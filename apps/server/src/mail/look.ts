// The look of a mail: the values of the app's own variables, written out,
// since a mail program reads no CSS variables and loads no stylesheet. Each
// name is that of the variable in apps/web/src/styles/tokens.css or
// scale.css, and tests/mail/templates.test.ts fails as soon as one of them
// differs there: a change to the app's colours or scale changes the mail in
// the same pull request (Beslissingen 2027-01-01). Sizes in rem are written
// in pixels, 16 to a rem, as a browser counts them.
export const look = {
  light: {
    background: "#F6F3EA",
    surface: "#FFFFFF",
    line: "#CED2D5",
    text: "#1A1D1F",
    "text-soft": "#444B4F",
    muted: "#6B7378",
    title: "#FFD800",
    "on-title": "#1A1D1F",
  },
  // The dark theme, which is also the app's theme when nothing is chosen.
  dark: {
    background: "#1E2224",
    surface: "#2A2F32",
    line: "#444B4F",
    text: "#F7F7F9",
    "text-soft": "#CED2D5",
    muted: "#757D82",
    title: "#FFD800",
    "on-title": "#1A1D1F",
  },
  scale: {
    "space-4": "16px",
    "space-5": "24px",
    "space-6": "32px",
    border: "1px",
    "radius-medium": "12px",
    "radius-large": "20px",
    "font-text": '"Barlow", sans-serif',
    "text-s": "14px",
    "text-m": "17px",
    "text-2xl": "32px",
    "weight-title": "700",
    "leading-text": "1.5",
    "tracking-label": "0.08em",
    "dialog-width": "512px",
  },
} as const;
