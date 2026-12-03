import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import type { GroupDetail } from "@/lib/org/group-repository";

// The Groups the Athlete is in, with level and objective (#220). Read only: the Manager's
// controls are a different component.
export function ClubGroupsSection({ groups }: { groups: GroupDetail[] }) {
  return (
    <section aria-labelledby="club-groups-title" className="flex flex-col gap-4">
      <h2 id="club-groups-title" className="font-heading text-headline-sm font-semibold">
        Mis grupos
      </h2>
      {groups.length === 0 ? (
        <EmptyState size="sm" title="Todavía no estás en ningún grupo" description="Tu Manager te añadirá a uno." />
      ) : (
        <ul className="flex flex-col gap-3">
          {groups.map((group) => (
            <li key={group.id}>
              <Card className="flex flex-col gap-2">
                <h3 className="font-heading text-lg font-semibold">{group.name}</h3>
                {group.level && (
                  <p className="text-body-sm text-text-secondary">
                    <span className="font-medium text-text-primary">Nivel:</span> {group.level}
                  </p>
                )}
                {group.objective && (
                  <p className="text-body-sm text-text-secondary">
                    <span className="font-medium text-text-primary">Objetivo:</span> {group.objective}
                  </p>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
