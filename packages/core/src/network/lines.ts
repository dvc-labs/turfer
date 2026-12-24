// When two numbers are one line number: "70a", "70A" and " 70a " are the
// same number, typed in three ways. A bus and a tram may still carry it, so
// the mode tells two lines of one number apart. Never to show: a line keeps
// its number as it was typed.
export function lineKey(publicNumber: string): string {
  return publicNumber.trim().toLowerCase();
}
