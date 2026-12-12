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
    await user.click(screen.getByRole('button', { name: /Following Live/i }));
    expect(screen.getByRole('button', { name: /Jump to Live/i })).toBeInTheDocument();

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
