import type { AdapterCallbacks, TelemetryAdapter } from './TelemetryAdapter';

interface SerialPortLike {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
}

interface NavigatorWithSerial extends Navigator {
  serial?: {
    requestPort(): Promise<SerialPortLike>;
  };
}

export function isWebSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

export class WebSerialAdapter implements TelemetryAdapter {
  readonly id = 'serial' as const;
  readonly label = 'USB Serial LoRa Ground Receiver';

  private baudRate: number;
  private port: SerialPortLike | null = null;
  private reader: ReadableStreamDefaultReader<string> | null = null;
  private aborted = false;

  constructor(baudRate = 115200) {
    this.baudRate = baudRate;
  }

  async connect(callbacks: AdapterCallbacks): Promise<void> {
    const nav = navigator as NavigatorWithSerial;
    if (!nav.serial) {
      callbacks.onStatus({
        state: 'error',
        detail: 'Web Serial API requires Chrome or Edge over HTTPS/localhost.',
      });
      throw new Error('Web Serial API is not supported in this browser.');
    }

    this.aborted = false;
    callbacks.onStatus({ state: 'connecting', detail: 'Waiting for USB Serial port selection...' });

    const port = await nav.serial.requestPort();
    await port.open({ baudRate: this.baudRate });
    this.port = port;

    callbacks.onStatus({
      state: 'connected',
      detail: `USB Serial connected @ ${this.baudRate} baud`,
    });

    if (!port.readable) {
      throw new Error('Selected serial port has no readable stream.');
    }

    const decoder = new TextDecoderStream();
    const pipePromise = port.readable
      .pipeTo(decoder.writable as unknown as WritableStream<Uint8Array>)
      .catch(() => undefined);

    const reader = decoder.readable.getReader();
    this.reader = reader;

    let buffer = '';
    try {
      while (!this.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;
        buffer += value;
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        const rxMs = Date.now();
        for (const line of lines) {
          if (line.trim()) {
            callbacks.onRawLine(line, rxMs);
          }
        }
      }
    } finally {
      reader.releaseLock();
      this.reader = null;
      await pipePromise;
    }
  }

  async disconnect(): Promise<void> {
    this.aborted = true;
    try {
      await this.reader?.cancel();
    } catch {
      // Ignore stream cancel errors during teardown
    }
    try {
      await this.port?.close();
    } catch {
      // Ignore close errors if port already dropped
    }
    this.port = null;
  }
}
