import { PICKUP_STEPS, TRACK_STEPS } from "@/lib/materials/track";
import { cn } from "@/lib/utils";
import styles from "./talk-to-order.module.css";

/** Where the order is, as a truck on a road with five stops. */
export function Road({ step, pickup }: { step: number; pickup?: boolean }) {
  const steps = pickup ? PICKUP_STEPS : TRACK_STEPS;
  const last = steps.length - 1;
  return (
    <div role="img" aria-label={`Step ${step + 1} of ${last + 1}: ${steps[step]}`}>
      <div className={styles.road} aria-hidden="true">
        <div className={styles.driven} style={{ width: `${(step / last) * 100}%` }} />
        {/* A small static cut-out already sized for this use. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/materials/truck.webp" alt="" width={760} height={308} className={styles.truck} style={{ left: `calc((100% - 124px) * ${step / last})` }} />
      </div>
      <ol className="mt-2 flex justify-between text-xs sm:text-sm" aria-hidden="true">
        {steps.map((name, i) => (
          <li key={name} className={cn(i === step ? "font-semibold text-foreground" : "text-muted-foreground")}>{name}</li>
        ))}
      </ol>
    </div>
  );
}
