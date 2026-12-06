import {
  Activity,
  Camera,
  CloudRain,
  Compass,
  FileSpreadsheet,
} from 'lucide-react';
import type { KeyboardEvent } from 'react';
import type { ViewId } from '../protocol/types';
import { useMissionStore } from '../store/missionStore';

const TABS: Array<{ id: ViewId; label: string; icon: typeof Activity }> = [
  { id: 'overview', label: 'Overview · Live HUD', icon: Activity },
  { id: 'spatial', label: '3D & Drop Map', icon: Compass },
  { id: 'imagery', label: 'Mangrove Imagery & Gaps', icon: Camera },
  { id: 'science', label: 'Water Vapour & ERA5', icon: CloudRain },
  { id: 'log', label: 'Packets & Export', icon: FileSpreadsheet },
];

export function ViewTabs() {
  const activeView = useMissionStore((s) => s.activeView);
  const setActiveView = useMissionStore((s) => s.setActiveView);

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const idx = TABS.findIndex((t) => t.id === activeView);
    if (idx === -1) return;

    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = TABS.length - 1;

    if (nextIdx !== null) {
      e.preventDefault();
      const target = TABS[nextIdx];
      setActiveView(target.id);
      document.getElementById(`tab-${target.id}`)?.focus();
    }
  };

  return (
    <div className="view-nav-wrap no-print">
      <div
        className="view-tabs"
        role="tablist"
        aria-label="Mission control views"
        onKeyDown={handleKeyDown}
      >
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const selected = activeView === tab.id;
          return (
            <button
              key={tab.id}
              id={`tab-${tab.id}`}
              type="button"
              role="tab"
              className="view-tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActiveView(tab.id)}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
