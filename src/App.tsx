import { useCallback, useEffect, useRef, useState } from 'react';
import { SimulationAdapter, type AnomalyType } from './adapters/SimulationAdapter';
import type { TelemetryAdapter } from './adapters/TelemetryAdapter';
import { WebSerialAdapter } from './adapters/WebSerialAdapter';
import { WebSocketAdapter } from './adapters/WebSocketAdapter';
import { ConnectionDialog } from './components/ConnectionDialog';
import { LiveAnnouncer } from './components/LiveAnnouncer';
import { ReplayBar } from './components/ReplayBar';
import { TopBar } from './components/TopBar';
import { ViewTabs } from './components/ViewTabs';
import { useMissionStore } from './store/missionStore';
import { ImageryView } from './views/ImageryView';
import { OverviewView } from './views/OverviewView';
import { ScienceView } from './views/ScienceView';
import { SpatialView } from './views/SpatialView';
import { TelemetryLogView } from './views/TelemetryLogView';

export function App() {
  const activeView = useMissionStore((s) => s.activeView);
  const simPlaying = useMissionStore((s) => s.simPlaying);
  const setAdapterMode = useMissionStore((s) => s.setAdapterMode);
  const setConnectionStatus = useMissionStore((s) => s.setConnectionStatus);
  const setSimPlaying = useMissionStore((s) => s.setSimPlaying);
  const setSimSpeed = useMissionStore((s) => s.setSimSpeed);
  const resetMissionData = useMissionStore((s) => s.resetMissionData);
  const ingestRawLines = useMissionStore((s) => s.ingestRawLines);
  const addFrame = useMissionStore((s) => s.addFrame);

  const [connectOpen, setConnectOpen] = useState(false);

  const adapterRef = useRef<TelemetryAdapter | null>(null);
  const pendingRef = useRef<Array<{ line: string; rxMs: number }>>([]);
  const flushTimerRef = useRef<number | null>(null);

  const flushPending = useCallback(() => {
    if (pendingRef.current.length === 0) return;
    const batch = pendingRef.current.splice(0, pendingRef.current.length);
    ingestRawLines(batch);
  }, [ingestRawLines]);

  const queueLine = useCallback(
    (line: string, rxMs: number) => {
      pendingRef.current.push({ line, rxMs });
      if (pendingRef.current.length >= 25) {
        flushPending();
      }
    },
    [flushPending],
  );

  const startAdapter = useCallback(
    async (adapter: TelemetryAdapter) => {
      const previous = adapterRef.current;
      adapterRef.current = adapter;
      pendingRef.current = [];
      if (previous) await previous.disconnect();
      if (adapterRef.current !== adapter) return;
      resetMissionData();
      setAdapterMode(adapter.id);

      await adapter.connect({
        onRawLine: (line, rxMs) => {
          if (adapterRef.current === adapter) queueLine(line, rxMs);
        },
        onFrame: (frame) => { if (adapterRef.current === adapter) addFrame(frame); },
        onStatus: (status) => { if (adapterRef.current === adapter) setConnectionStatus(status); },
      });
      flushPending();
    },
    [addFrame, flushPending, queueLine, resetMissionData, setAdapterMode, setConnectionStatus],
  );

  useEffect(() => {
    flushTimerRef.current = window.setInterval(flushPending, 100);
    const sim = new SimulationAdapter();
    void startAdapter(sim);

    return () => {
      if (flushTimerRef.current !== null) {
        window.clearInterval(flushTimerRef.current);
      }
      void adapterRef.current?.disconnect();
      adapterRef.current = null;
    };
  }, [flushPending, startAdapter]);

  const handleToggleSimPlay = () => {
    const adapter = adapterRef.current;
    if (adapter instanceof SimulationAdapter) {
      const next = !simPlaying;
      adapter.setPlaying(next);
      setSimPlaying(next);
    }
  };

  const handleChangeSimSpeed = (speed: 1 | 2 | 5) => {
    const adapter = adapterRef.current;
    if (adapter instanceof SimulationAdapter) {
      adapter.setSpeed(speed);
      setSimSpeed(speed);
    }
  };

  const handleRestartSim = () => {
    const adapter = adapterRef.current;
    if (adapter instanceof SimulationAdapter) {
      pendingRef.current = [];
      resetMissionData();
      setSimPlaying(true);
      adapter.restart();
    }
  };

  const handleInjectAnomaly = (type: AnomalyType) => {
    const adapter = adapterRef.current;
    if (adapter instanceof SimulationAdapter) {
      adapter.injectAnomaly(type);
    }
  };

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-workspace">
        Skip to mission workspace
      </a>

      <LiveAnnouncer />
      <TopBar onOpenConnect={() => setConnectOpen(true)} />
      <ReplayBar
        onToggleSimPlay={handleToggleSimPlay}
        onChangeSimSpeed={handleChangeSimSpeed}
        onRestartSim={handleRestartSim}
        onInjectAnomaly={handleInjectAnomaly}
      />
      <ViewTabs />

      <main id="main-workspace" className="workspace" tabIndex={-1}>
        {activeView === 'overview' && <OverviewView />}
        {activeView === 'spatial' && <SpatialView />}
        {activeView === 'imagery' && <ImageryView />}
        {activeView === 'science' && <ScienceView />}
        {activeView === 'log' && <TelemetryLogView />}
      </main>

      <ConnectionDialog
        open={connectOpen}
        onClose={() => setConnectOpen(false)}
        onBeginReplay={() => {
          const previous = adapterRef.current;
          adapterRef.current = null;
          pendingRef.current = [];
          void previous?.disconnect();
          resetMissionData();
          setAdapterMode('replay');
        }}
        onUseSimulation={() => {
          void startAdapter(new SimulationAdapter());
        }}
        onConnectSerial={async (baudRate) => {
          const serialAdapter = new WebSerialAdapter(baudRate);
          await startAdapter(serialAdapter);
        }}
        onConnectWebSocket={async (url) => {
          const wsAdapter = new WebSocketAdapter(url);
          await startAdapter(wsAdapter);
        }}
      />
    </div>
  );
}

export default App;
