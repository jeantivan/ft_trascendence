import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import type { VolumeTrend } from "@/lib/analytics/volume-trend";
import { type AnalyticsViewerRole, formatDeltaPercent, formatVolumeKm } from "./format";

export interface VolumeAlertBannerProps {
  volumeTrend: VolumeTrend;
  viewerRole?: AnalyticsViewerRole;
  athleteLabel?: string;
}

const VOLUME_ALERT_COPY: Record<
  AnalyticsViewerRole,
  {
    intro: (athleteLabel?: string) => string;
    recommendation: string;
  }
> = {
  athlete: {
    intro: () => "Tu volumen semanal total de kilómetros ha subido a ",
    recommendation:
      " la semana anterior (más de un 10 % sobre el total semanal). Aumenta el kilometraje de forma progresiva para cuidar tu recuperación.",
  },
  manager: {
    intro: (athleteLabel) =>
      `El volumen semanal total de kilómetros ${athleteLabel ? `de ${athleteLabel} ` : "de este atleta "}ha subido a `,
    recommendation:
      " la semana anterior (más de un 10 % sobre el total semanal). Conviene revisar la progresión de carga para cuidar su recuperación.",
  },
};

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

  const copy = VOLUME_ALERT_COPY[viewerRole];

  return (
    <Alert variant="warning">
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="warning" className="max-w-full whitespace-normal">
            Volume Alert · {formatDeltaPercent(volumeTrend.deltaPercent, true)} vs. semana anterior
          </Badge>
        </div>
        <p>
          {copy.intro(athleteLabel)}
          <strong className="tabular-nums text-text-primary">
            {formatVolumeKm(volumeTrend.currentWeekMeters)}
          </strong>{" "}
          frente a{" "}
          <strong className="tabular-nums text-text-primary">
            {formatVolumeKm(volumeTrend.previousWeekMeters)}
          </strong>
          {copy.recommendation}
        </p>
      </div>
    </Alert>
  );
}
