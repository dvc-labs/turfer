// A delay in minutes, early or late, with − and + to step a minute: on a
// phone that is quicker than typing a sign. On time is 0. An empty field is
// a delay nobody knows, which counts for nothing in the punctuality. The
// field starts with what the screen gives it, such as 0 for a new ride or
// nothing for a ride whose delay is unknown, and never fills itself in.
import { delayLimitMin } from "@turfer/core";
import { button } from "./button.ts";
import { type Field, type FieldOptions, field } from "./field.ts";

// A delay as someone types it: +3, -2, 0. Null for an empty field, and
// undefined for what is no number of minutes, or more than a day.
export function parseDelay(typed: string): number | null | undefined {
  const value = typed.trim().replace("−", "-");
  if (value === "") return null;
  if (!/^[+-]?\d{1,4}$/.test(value)) return undefined;
  const minutes = Number(value);
  return Math.abs(minutes) <= delayLimitMin ? minutes : undefined;
}

// A late one with its sign, so +3 and -3 never look alike.
export const showDelay = (minutes: number | null): string =>
  minutes === null ? "" : minutes > 0 ? `+${String(minutes)}` : String(minutes);

export interface DelayFieldOptions extends Omit<FieldOptions, "type" | "actions" | "value"> {
  value: number | null;
  labels: { less: string; more: string };
  // A step, or a typed delay that was left.
  onChange?: () => void;
}

export function delayField({ value, labels, onChange, ...options }: DelayFieldOptions): Field {
  const set = (minutes: number) => {
    delay.setValue(showDelay(minutes));
    onChange?.();
  };
  // From what stands in the field; from nothing when that is no delay.
  const step = (by: number) =>
    set(Math.max(-delayLimitMin, Math.min(delayLimitMin, (parseDelay(delay.input.value) ?? 0) + by)));
  const delay: Field = field({
    ...options,
    type: "number",
    value: showDelay(value),
    actions: [
      button({ label: "−", kind: "secondary", size: "compact", name: labels.less, onClick: () => step(-1) }),
      button({ label: "+", kind: "secondary", size: "compact", name: labels.more, onClick: () => step(1) }),
    ],
  });
  if (onChange) delay.input.addEventListener("change", onChange);
  return delay;
}
