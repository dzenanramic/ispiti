import { DURATION_MINUTES } from "@/lib/durations";

/** `<option>` stavke za izbor trajanja testa; vrijednost je u sekundama. */
export function DurationOptions() {
  return DURATION_MINUTES.map((minutes) => (
    <option key={minutes} value={minutes * 60}>
      {minutes} min
    </option>
  ));
}
