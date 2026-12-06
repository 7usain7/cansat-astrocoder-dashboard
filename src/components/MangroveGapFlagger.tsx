import { Download } from 'lucide-react';
import type { CameraFrame, MangroveBedPosition, MangrovePositionStatus } from '../protocol/types';
import { getBedCoverageStats } from '../store/missionStore';
import { buildMangroveInspectionCsv, triggerBrowserDownload } from '../utils/exporters';

interface MangroveGapFlaggerProps {
  positions: MangroveBedPosition[];
  frames: CameraFrame[];
  selectedBedId: string | null;
  onSelectBed: (id: string) => void;
  onUpdatePosition: (
    id: string,
    patch: Partial<Pick<MangroveBedPosition, 'status' | 'notes' | 'flaggedForGroundVisit' | 'canopyScorePct'>>,
  ) => void;
}

const STATUS_LABELS: Record<MangrovePositionStatus, string> = {
  healthy: 'Healthy Canopy',
  sparse: 'Sparse — Monitor',
  'bare-gap': 'Bare Gap — Inspect',
  unassessable: 'Unassessable',
};

export function MangroveGapFlagger({
  positions,
  frames,
  selectedBedId,
  onSelectBed,
  onUpdatePosition,
}: MangroveGapFlaggerProps) {
  const stats = getBedCoverageStats(positions);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          <span className="pill ok">Assessable: {stats.assessableCount}/{positions.length}</span>
          <span className="pill info">Cover: {stats.coverPct}%</span>
          <span className="pill crit">Bare Gaps: {stats.bareGapCount}</span>
          <span className="pill warn">Flagged Visits: {stats.flaggedCount}</span>
        </div>

        <button
          type="button"
          className="btn sm primary"
          onClick={() => {
            const csv = buildMangroveInspectionCsv(positions, frames);
            triggerBrowserDownload(csv, 'astrocoder-mangrove-inspection.csv', 'text/csv;charset=utf-8');
          }}
        >
          <Download size={14} /> Export Ground Inspection CSV
        </button>
      </div>

      <div
        className="table-wrapper responsive-stack"
        tabIndex={0}
        role="region"
        aria-labelledby="bed-table-caption"
      >
        <table className="data-table">
          <caption id="bed-table-caption">
            Marked grey mangrove planting positions (B1–B12) — click a row or map pin to update field status
          </caption>
          <thead>
            <tr>
              <th scope="col">Pos</th>
              <th scope="col">Status</th>
              <th scope="col">Visit</th>
              <th scope="col">Notes</th>
            </tr>
          </thead>
          <tbody>
            {positions.map((pos) => (
              <tr
                key={pos.id}
                className={selectedBedId === pos.id ? 'selected-row' : ''}
                onClick={() => onSelectBed(pos.id)}
              >
                <th scope="row">{pos.id}</th>
                <td data-label="Status">
                  <select
                    aria-label={`Status for ${pos.id}`}
                    className="select"
                    style={{ minBlockSize: '30px', padding: '3px 8px', fontSize: '0.78rem' }}
                    value={pos.status}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => {
                      const next = e.target.value as MangrovePositionStatus;
                      onUpdatePosition(pos.id, {
                        status: next,
                        flaggedForGroundVisit: next === 'bare-gap' || next === 'sparse',
                        canopyScorePct:
                          next === 'healthy' ? 90 : next === 'sparse' ? 50 : next === 'bare-gap' ? 8 : 0,
                      });
                    }}
                  >
                    {Object.entries(STATUS_LABELS).map(([val, lbl]) => (
                      <option key={val} value={val}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                </td>
                <td data-label="Ground Visit">
                  <input
                    type="checkbox"
                    aria-label={`Flag ${pos.id} for ground visit`}
                    checked={pos.flaggedForGroundVisit}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) =>
                      onUpdatePosition(pos.id, { flaggedForGroundVisit: e.target.checked })
                    }
                  />
                </td>
                <td data-label="Notes" style={{ whiteSpace: 'normal', minWidth: '180px' }}>
                  <input
                    aria-label={`Notes for ${pos.id}`}
                    className="input"
                    style={{ minBlockSize: '30px', padding: '3px 8px', width: '100%', fontSize: '0.78rem' }}
                    value={pos.notes}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => onUpdatePosition(pos.id, { notes: e.target.value })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
