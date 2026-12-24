// A time of the clock with a button beside it that fills in the time now, as
// someone does who logs a ride on the stop. The field tidies what was typed
// (742 becomes 07:42) before it tells the screen.
import { button } from "./button.ts";
import { type Field, type FieldOptions, field } from "./field.ts";

export interface TimeFieldOptions extends Omit<FieldOptions, "type" | "actions"> {
  // The time now, as uu:mm, from the clock of the app.
  now: () => string;
  labels: { now: string };
  // A time typed and left, or filled in with now.
  onChange?: () => void;
}

export function timeField({ now, labels, onChange, ...options }: TimeFieldOptions): Field {
  const time: Field = field({
    ...options,
    type: "time",
    actions: [
      button({
        label: labels.now,
        kind: "secondary",
        size: "compact",
        onClick: () => {
          time.setValue(now());
          onChange?.();
        },
      }),
    ],
  });
  // After the field's own listener, which tidies the time.
  if (onChange) time.input.addEventListener("change", onChange);
  return time;
}
