import { useCallback, useEffect, useRef, useState } from 'react';
import { SimulationAdapter, type AnomalyType } from './adapters/SimulationAdapter';
import type { TelemetryAdapter } from './adapters/TelemetryAdapter';
import { WebSerialAdapter } from './adapters/WebSerialAdapter';
import { WebSocketAdapter } from './adapters/WebSocketAdapter';
import { readRecordingText, type TelemetryImport } from './adapters/hexstarRecording';
import bahrainBayCsv from './adapters/bahrain-bay-simulated.csv?raw';
import { fetchAreaObservation } from './adapters/areaWeather';
import { loadWorkspaceRecording } from './adapters/workspaceRecording';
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
  const openingRecording = useRef<AbortController | null>(null);
  const [recordingError, setRecordingError] = useState('');
  const calibrationBeforeSnapshot = useRef<number | null>(null);
  const clearSource = useCallback(() => {
    resetMissionData();
    if (calibrationBeforeSnapshot.current !== null) {
      useMissionStore.setState({ referenceP0Hpa: calibrationBeforeSnapshot.current });
      calibrationBeforeSnapshot.current = null;
    }
  }, [resetMissionData]);

  const loadReplay = useCallback((parsed: TelemetryImport, label: string) => {
    openingRecording.current?.abort();
    const previous = adapterRef.current;
    adapterRef.current = null;
    pendingRef.current = [];
    void previous?.disconnect();
    clearSource();
    setAdapterMode('replay');
    if (parsed.recording?.simulatedBahrainBay) {
      calibrationBeforeSnapshot.current = useMissionStore.getState().referenceP0Hpa;
      useMissionStore.setState({ referenceP0Hpa: 1023 });
    }
    if (parsed.recording) useMissionStore.setState({ recording: parsed.recording });
    const now = Date.now();
    if (parsed.hexstarCount || parsed.recording) useMissionStore.getState().setBatteryProfile('5v-hexstar');
    ingestRawLines(parsed.lines.map((line, i) => ({ line, rxMs: parsed.receivedAt?.[i] ?? now + i })));
    if (parsed.recording) {
      const recording = parsed.recording;
      useMissionStore.setState({ activeView: recording.simulatedBahrainBay ? 'overview' : 'log', activeRunId: recording.code ?? null });
      if (!recording.areaWeather && recording.startTimeMs !== undefined) {
        void fetchAreaObservation(recording.startTimeMs).then(observation => {
          if (observation && useMissionStore.getState().recording === recording) {
            useMissionStore.setState({ recording: { ...recording, areaWeather: observation } });
          }
        }).catch(() => { /* The original recording remains usable offline. */ });
      }
    }
    setConnectionStatus({ state: 'connected', detail: `Replay loaded · ${label}` });
    setRecordingError('');
  }, [ingestRawLines, clearSource, setAdapterMode, setConnectionStatus]);

  const openBahrainBay = useCallback(() => {
    loadReplay(readRecordingText(bahrainBayCsv, {}), 'Bahrain Bay simulated drop');
  }, [loadReplay]);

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
      openingRecording.current?.abort();
      setRecordingError('');
      const previous = adapterRef.current;
      adapterRef.current = adapter;
      pendingRef.current = [];
      if (previous) await previous.disconnect();
      if (adapterRef.current !== adapter) return;
      clearSource();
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
    [addFrame, flushPending, queueLine, clearSource, setAdapterMode, setConnectionStatus],
  );

  useEffect(() => {
    flushTimerRef.current = window.setInterval(flushPending, 100);
    const path = new URLSearchParams(window.location.search).get('recording');
    if (path) {
      const request = new AbortController();
      openingRecording.current = request;
      setAdapterMode('replay');
      void loadWorkspaceRecording(path, request.signal).then(parsed => {
        if (!request.signal.aborted) loadReplay(parsed, parsed.recording?.code ?? 'Hexstar session');
      }).catch((error: Error) => {
        if (!request.signal.aborted) setRecordingError(error.message);
      });
    } else {
      openBahrainBay();
    }

    return () => {
      openingRecording.current?.abort();
      if (flushTimerRef.current !== null) {
        window.clearInterval(flushTimerRef.current);
      }
      void adapterRef.current?.disconnect();
      adapterRef.current = null;
    };
  }, [flushPending, loadReplay, setAdapterMode, openBahrainBay]);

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
        {recordingError && <p role="alert" className="panel plate">{recordingError}</p>}
        {activeView === 'overview' && <OverviewView />}
        {activeView === 'spatial' && <SpatialView />}
        {activeView === 'imagery' && <ImageryView />}
        {activeView === 'science' && <ScienceView />}
        {activeView === 'log' && <TelemetryLogView />}
      </main>

      <ConnectionDialog
        open={connectOpen}
        onClose={() => setConnectOpen(false)}
        onLoadReplay={loadReplay}
        onOpenBahrainBay={openBahrainBay}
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
