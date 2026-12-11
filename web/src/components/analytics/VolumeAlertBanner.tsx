import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import type { VolumeTrend } from "@/lib/analytics/volume-trend";
import { formatDeltaPercent, formatVolumeKm } from "./format";

export interface VolumeAlertBannerProps {
  volumeTrend: VolumeTrend;
  viewerRole?: "athlete" | "manager";
  athleteLabel?: string;
}

/**
 * Displays a warning banner when completed weekly volume rises more than 10%
 * compared to the previous week.
 */
export function VolumeAlertBanner({
  volumeTrend,
  viewerRole = "athlete",
  athleteLabel,
}: VolumeAlertBannerProps) {
  if (!volumeTrend.volumeAlertTriggered) {
    return null;
  }

  return (
    <Alert variant="warning">
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="warning">
            Volume Alert · {formatDeltaPercent(volumeTrend.deltaPercent, true)} vs. semana anterior
          </Badge>
        </div>
        {viewerRole === "manager" ? (
          <p>
            El volumen semanal completado{" "}
            {athleteLabel ? `de ${athleteLabel} ` : "de este atleta "}ha subido a{" "}
            <strong className="tabular-nums text-text-primary">
              {formatVolumeKm(volumeTrend.currentWeekMeters)}
            </strong>{" "}
            frente a{" "}
            <strong className="tabular-nums text-text-primary">
              {formatVolumeKm(volumeTrend.previousWeekMeters)}
            </strong>{" "}
            la semana anterior. Conviene revisar la progresión de carga para cuidar su
            recuperación.
          </p>
        ) : (
          <p>
            Tu volumen semanal completado ha subido a{" "}
            <strong className="tabular-nums text-text-primary">
              {formatVolumeKm(volumeTrend.currentWeekMeters)}
            </strong>{" "}
            frente a{" "}
            <strong className="tabular-nums text-text-primary">
              {formatVolumeKm(volumeTrend.previousWeekMeters)}
            </strong>{" "}
            la semana anterior. Aumenta el kilometraje de forma progresiva para cuidar tu
            recuperación.
          </p>
        )}
      </div>
    </Alert>
  );
}
