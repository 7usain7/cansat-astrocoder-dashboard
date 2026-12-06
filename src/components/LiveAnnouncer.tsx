import { useMissionStore } from '../store/missionStore';

export function LiveAnnouncer() {
  const lastAnnouncement = useMissionStore((s) => s.lastAnnouncement);
  const criticalAnnouncement = useMissionStore((s) => s.criticalAnnouncement);

  return (
    <div className="visually-hidden">
      <div aria-live="polite" aria-atomic="true">
        {lastAnnouncement}
      </div>
      <div role="alert" aria-atomic="true">
        {criticalAnnouncement}
      </div>
    </div>
  );
}
