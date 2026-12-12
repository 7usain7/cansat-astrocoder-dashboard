import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { useMissionStore } from './store/missionStore';

vi.mock('./components/DropMap', () => ({
  DropMap: () => <div data-testid="drop-map-mock">Ras Sanad Drop Map</div>,
}));

vi.mock('./components/CanSat3D', () => ({
  CanSat3D: () => <div data-testid="cansat-3d-mock">3D CanSat Attitude</div>,
}));

describe('AstroCoder Mission Control App', () => {
  beforeEach(() => {
    useMissionStore.setState(useMissionStore.getInitialState());
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('opens a Hexstar diagnostic CSV in the recording table and keeps its invalid pressure out of science', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: /Connect \/ Import/i }));
    await user.click(screen.getByRole('tab', { name: /File Import/i }));
    const header = 'time,temperature,humidity,pressure,altitude,batteryVoltage,batteryPercent,rssi,snr';
    const csv = [header, ...Array.from({ length: 31 }, (_, i) =>
      `2026-12-12T08:01:${String(i).padStart(2, '0')}Z,0,,2.35,30355.89,4.87,97,,`)].join('\n');
    const file = Object.assign(new File([csv], 'telemetry.csv', { type: 'text/csv' }), { text: async () => csv });
    await user.upload(screen.getByLabelText('Telemetry CSV / JSON'), file);
    const panel = await screen.findByRole('region', { name: 'Hexstar recording' });
    expect(within(panel).getByText(/0 of 31 rows passed/)).toBeVisible();
    expect(within(panel).getByText(/19\.0 °C · 63\.85% RH/)).toBeVisible();
    await user.click(within(panel).getByRole('button', { name: 'Next rows' }));
    expect(within(panel).getByText('2026-12-12T08:01:30Z', { selector: 'td' })).toBeVisible();
    expect(within(panel).getByRole('cell', { name: '4.87' })).toBeVisible();
    await user.click(screen.getByRole('tab', { name: /Water Vapour & ERA5/i }));
    expect(screen.getByText(/None of the 31 recorded rows passed/)).toBeVisible();
    const comparison = screen.getByRole('table', { name: /Imported flight/ });
    expect(within(comparison).getByRole('columnheader', { name: 'Airport observation' })).toBeVisible();
    expect(within(comparison).getByRole('row', { name: /Air temperature/ }).children[1]).toHaveTextContent('19.0 °C');
    const pressure = within(comparison).getByRole('row', { name: /Surface pressure/ });
    expect(pressure.children[1]).toHaveTextContent('—');
    expect(pressure.children[3]).toHaveTextContent('—');
    expect(screen.getByText('Airport vapour pressure deficit')).toBeVisible();
    expect(useMissionStore.getState().samples).toHaveLength(0);
  });

  it('compares only imported near-surface packets and keeps dated references offline', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: /Connect \/ Import/i }));
    await user.click(screen.getByRole('tab', { name: /File Import/i }));
    fireEvent.change(screen.getByLabelText(/Paste Hexstar API JSON/i), { target: { value: [
      '22,1015,10,0,0,0,0,0,1,26.18,50.56,65,4.6',
      '35,980,300,0,0,0,0,0,1,26.18,50.56,80,4.6',
    ].join('\n') } });
    await user.click(screen.getByRole('button', { name: 'Load Pasted Capture' }));
    await user.click(screen.getByRole('button', { name: /Close connection dialog/i }));
    await user.click(screen.getByRole('tab', { name: /Water Vapour & ERA5/i }));
    const table = screen.getByRole('table', { name: /Imported flight/ });
    const cells = within(table).getByRole('row', { name: /Air temperature/ }).querySelectorAll('td');
    expect(cells[0]).toHaveTextContent('22.0 °C');
    expect(cells[2]).toHaveTextContent('-1.4 °C');
    expect(within(table).getByRole('columnheader', { name: /ERA5 2026-12-06/ })).toBeVisible();
    expect(await screen.findAllByText(/Refresh failed · showing saved day/)).toHaveLength(2);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
    expect(useMissionStore.getState().samples).toHaveLength(2);
    act(() => { useMissionStore.getState().resetMissionData(); });
    expect(cells[0]).toHaveTextContent('—');
    expect(cells[2]).toHaveTextContent('—');
  });

  it('renders brand, switches across all 5 views, opens Connect dialog, and injects test packet', async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(screen.getByText(/CanSat Bahrain 2026/i)).toBeInTheDocument();
    expect(screen.getByText('Barometric Altitude')).toBeInTheDocument();

    // Switch to 3D & Drop Map
    await user.click(screen.getByRole('tab', { name: /3D & Drop Map/i }));
    expect(screen.getByTestId('drop-map-mock')).toBeInTheDocument();

    // Switch to Mangrove Imagery & Gaps
    await user.click(screen.getByRole('tab', { name: /Mangrove Imagery & Gaps/i }));
    expect(screen.getByText(/Export Ground Inspection CSV/i)).toBeInTheDocument();

    // Switch to Water Vapour & ERA5
    await user.click(screen.getByRole('tab', { name: /Water Vapour & ERA5/i }));
    expect(screen.getByText(/Physical Models & DHT11 Uncertainty/i)).toBeInTheDocument();

    // Switch to Packets & Export and inject a live CSV line
    await user.click(screen.getByRole('button', { name: /Connect \/ Import/i }));
    await user.click(screen.getByRole('button', { name: /Reset Live Simulation/i }));
    await user.click(screen.getByRole('tab', { name: /Packets & Export/i }));
    const countBefore = useMissionStore.getState().samples.length;
    await user.click(screen.getByRole('button', { name: /Inject Packet/i }));
    expect(useMissionStore.getState().samples.length).toBeGreaterThan(countBefore);

    // Open and close Connect / Import dialog
    await user.click(screen.getByRole('button', { name: /Connect \/ Import/i }));
    expect(screen.getByText(/Connect CanSat or Import Flight Logs/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Close connection dialog/i }));
  });

  it('locks replay mode across views without triggering React snapshot loops', async () => {
    const user = userEvent.setup();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<App />);

    // Lock replay mode at current packet
    expect(useMissionStore.getState().recording?.rows).toHaveLength(121);
    expect(useMissionStore.getState().samples).toHaveLength(118);
    expect(useMissionStore.getState().samples.at(-1)?.altitudeM).toBeCloseTo(0);
    expect(useMissionStore.getState().samples.at(-1)?.rhPercent).toBe(63.85);
    await user.click(screen.getByRole('button', { name: /Frozen snapshot/i }));
    expect(screen.getByRole('button', { name: /Return to final packet/i })).toBeInTheDocument();

    // Verify switching across all views that consume visible samples works cleanly
    await user.click(screen.getByRole('tab', { name: /3D & Drop Map/i }));
    expect(screen.getByTestId('drop-map-mock')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Water Vapour & ERA5/i }));
    expect(screen.getByText(/Physical Models & DHT11 Uncertainty/i)).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Overview · Live HUD/i }));
    expect(screen.getByText('Barometric Altitude')).toBeInTheDocument();

    const loopWarnings = errorSpy.mock.calls.filter((call) =>
      call.some((arg) => String(arg).includes('getSnapshot') || String(arg).includes('Maximum update depth')),
    );
    expect(loopWarnings).toHaveLength(0);

    errorSpy.mockRestore();
  });
});
