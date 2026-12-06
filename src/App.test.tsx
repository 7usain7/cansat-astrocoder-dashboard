import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { useMissionStore } from './store/missionStore';

vi.mock('./components/DropMap', () => ({
  DropMap: () => <div data-testid="drop-map-mock">Ras Sanad Drop Map</div>,
}));

vi.mock('./components/CanSat3D', () => ({
  CanSat3D: () => <div data-testid="cansat-3d-mock">3D CanSat Attitude</div>,
}));

describe('AstroCoder Mission Control App', () => {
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
