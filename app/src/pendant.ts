/**
 * Talks to the Memo pendant firmware (firmware/README.md, "Bluetooth protocol").
 *
 * The pendant records on its own SD card. The phone:
 *   - connects (first time: Android asks for the pendant's PIN),
 *   - sets the pendant's clock, shows battery / recording status,
 *   - starts / stops recording,
 *   - syncs: lists files, downloads each finished one into the upload queue, then deletes it
 *     from the pendant (only after the phone has the whole file).
 */
import * as SecureStore from 'expo-secure-store';
import { PermissionsAndroid, Platform } from 'react-native';
import { BleManager, ConnectionPriority, Device, Subscription } from 'react-native-ble-plx';
import { File } from 'expo-file-system';
import { enqueue, newQueueFile, uploadPending } from './uploads';

const SVC = '6d656d6f-0001-4a2b-9c1e-5f2d7a3b8c40';
const CTRL = '6d656d6f-0002-4a2b-9c1e-5f2d7a3b8c40';
const DATA = '6d656d6f-0003-4a2b-9c1e-5f2d7a3b8c40';
const STAT = '6d656d6f-0004-4a2b-9c1e-5f2d7a3b8c40';
const SAVED_KEY = 'memo_pendant_v2';
const SAMPLE_RATE = 16000;

export type PendantStatus = {
  recording: boolean;
  sdOk: boolean;
  clockSet: boolean;
  charging: boolean;
  usbPower: boolean;
  battery: number;
  batteryMv: number;
  fileCount: number;
  freeMb: number;
  recSeconds: number;
};
export type PendantFile = { id: number; size: number; startEpoch: number; samples: number; recording: boolean };
export type PendantState = {
  bluetooth: 'unknown' | 'ready' | 'off' | 'denied';
  scanning: boolean;
  connecting: boolean;
  connected: boolean;
  pairing: boolean;
  device: { id: string; name: string } | null;
  saved: { id: string; name: string } | null;
  status: PendantStatus | null;
  sync: { active: boolean; index: number; total: number; bytes: number; totalBytes: number } | null;
  lastSync: number | null;
  message: string;
};
type Listener = (s: PendantState) => void;

// ---------------------------------------------------------------- bytes
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const LOOKUP = (() => {
  const t = new Uint8Array(256);
  for (let i = 0; i < B64.length; i++) t[B64.charCodeAt(i)] = i;
  return t;
})();
export function fromB64(b64: string): Uint8Array {
  const s = b64.replace(/=+$/, '');
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < s.length; i += 4) {
    const a = LOOKUP[s.charCodeAt(i)], b = LOOKUP[s.charCodeAt(i + 1)], c = LOOKUP[s.charCodeAt(i + 2)], d = LOOKUP[s.charCodeAt(i + 3)];
    out[o++] = (a << 2) | (b >> 4);
    if (o < out.length) out[o++] = ((b & 15) << 4) | (c >> 2);
    if (o < out.length) out[o++] = ((c & 3) << 6) | d;
  }
  return out;
}
export function toB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = bytes[i + 1] ?? 0, c = bytes[i + 2] ?? 0;
    s += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)] + (i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : '=') + (i + 2 < bytes.length ? B64[c & 63] : '=');
  }
  return s;
}
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const putU32 = (b: Uint8Array, o: number, v: number) => {
  b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- pendant
class Pendant {
  private manager = new BleManager();
  private listeners = new Set<Listener>();
  private subs: Subscription[] = [];
  private listWaiter: { items: PendantFile[]; resolve: (f: PendantFile[]) => void; reject: (e: Error) => void } | null = null;
  private delWaiter: { id: number; resolve: (ok: boolean) => void } | null = null;
  private read: {
    id: number; size: number; expected: number; file: File; handle: ReturnType<File['open']>; buf: Uint8Array[]; bufLen: number;
    lastPacket: number; resolve: () => void; reject: (e: Error) => void;
  } | null = null;
  private syncing = false;

  state: PendantState = {
    bluetooth: 'unknown', scanning: false, connecting: false, connected: false, pairing: false,
    device: null, saved: null, status: null, sync: null, lastSync: null, message: '',
  };

  constructor() {
    this.manager.onStateChange((s) => {
      this.set({ bluetooth: s === 'PoweredOn' ? 'ready' : s === 'PoweredOff' ? 'off' : this.state.bluetooth });
    }, true);
    SecureStore.getItemAsync(SAVED_KEY).then((raw) => raw && this.set({ saved: JSON.parse(raw) }));
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }
  private set(p: Partial<PendantState>) {
    this.state = { ...this.state, ...p };
    this.listeners.forEach((l) => l(this.state));
  }
  private msg(message: string) {
    this.set({ message });
  }

  async requestPermissions(): Promise<boolean> {
    if (Platform.OS !== 'android') return true;
    const perms = Number(Platform.Version) >= 31
      ? [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]
      : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
    const res = await PermissionsAndroid.requestMultiple(perms);
    const ok = Object.values(res).every((r) => r === PermissionsAndroid.RESULTS.GRANTED);
    if (!ok) this.set({ bluetooth: 'denied' });
    return ok;
  }

  /** Finds the pendant (or reconnects to the saved one) and connects. */
  async connect(): Promise<boolean> {
    if (this.state.connected || this.state.connecting || this.state.scanning) return this.state.connected;
    if (!(await this.requestPermissions())) {
      this.msg('Bluetooth ki permission chahiye. Phone ki Settings → Apps → Memo → Permissions mein "Nearby devices" allow karo.');
      return false;
    }
    if (this.state.saved) {
      if (await this.connectTo(this.state.saved.id, this.state.saved.name, true)) return true;
    }
    const found = await this.scan();
    return found ? this.connectTo(found.id, found.name, false) : false;
  }

  private scan(): Promise<{ id: string; name: string } | null> {
    this.set({ scanning: true });
    this.msg('Pendant dhoondh raha hun... pendant on rakho aur phone ke paas rakho.');
    return new Promise((resolve) => {
      const done = (v: { id: string; name: string } | null) => {
        this.manager.stopDeviceScan();
        clearTimeout(timer);
        this.set({ scanning: false });
        if (!v) this.msg('Pendant nahi mila. Pendant ka button dabake on karo aur dobara try karo.');
        resolve(v);
      };
      const timer = setTimeout(() => done(null), 12000);
      this.manager.startDeviceScan([SVC], null, (err, dev) => {
        if (err) return done(null);
        if (dev) done({ id: dev.id, name: dev.name || dev.localName || 'Memo' });
      });
    });
  }

  private async connectTo(id: string, name: string, quiet: boolean): Promise<boolean> {
    this.set({ connecting: true });
    if (!quiet) this.msg('Pendant se jud raha hun...');
    try {
      let dev: Device = await this.manager.connectToDevice(id, { requestMTU: 247, timeout: 10000 });
      dev = await dev.discoverAllServicesAndCharacteristics();
      if (Platform.OS === 'android') await this.manager.requestConnectionPriorityForDevice(id, ConnectionPriority.High).catch(() => {});
      this.subs.forEach((s) => s.remove());
      this.subs = [
        this.manager.onDeviceDisconnected(id, () => this.onDisconnected()),
      ];
      // Reading an encrypted characteristic makes Android ask for the PIN the first time.
      this.set({ pairing: true });
      this.msg('Pehli baar phone pendant ka PIN maangega. Wahi 6 digit PIN daalo jo firmware mein set hai.');
      let ok = false;
      for (let i = 0; i < 20 && !ok; i++) {
        try {
          const ch = await this.manager.readCharacteristicForDevice(id, SVC, STAT);
          if (ch.value) this.onStatus(fromB64(ch.value));
          ok = true;
        } catch {
          await sleep(1500);
        }
      }
      this.set({ pairing: false });
      if (!ok) throw new Error('pairing');
      this.subs.push(
        this.manager.monitorCharacteristicForDevice(id, SVC, DATA, (err, ch) => { if (!err && ch?.value) this.onData(fromB64(ch.value)); }),
        this.manager.monitorCharacteristicForDevice(id, SVC, STAT, (err, ch) => { if (!err && ch?.value) this.onStatus(fromB64(ch.value)); }),
      );
      const saved = { id, name };
      await SecureStore.setItemAsync(SAVED_KEY, JSON.stringify(saved));
      this.set({ device: saved, saved, connected: true, connecting: false });
      await this.send([0x01, ...this.u32bytes(Math.floor(Date.now() / 1000))]); // set the clock
      this.msg('');
      return true;
    } catch (e: any) {
      this.set({ connecting: false, pairing: false });
      await this.manager.cancelDeviceConnection(id).catch(() => {});
      if (!quiet) this.msg(e?.message === 'pairing'
        ? 'PIN match nahi hua ya time nikal gaya. Dobara "Pendant jodo" dabao aur sahi PIN daalo.'
        : 'Pendant se jud nahi paya. Pendant ko phone ke paas rakho aur dobara try karo.');
      return false;
    }
  }

  private onDisconnected() {
    this.subs.forEach((s) => s.remove());
    this.subs = [];
    if (this.read) { this.read.reject(new Error('disconnected')); }
    if (this.listWaiter) { this.listWaiter.reject(new Error('disconnected')); this.listWaiter = null; }
    this.set({ connected: false, device: null, sync: null });
  }

  async disconnect() {
    if (this.state.device) await this.manager.cancelDeviceConnection(this.state.device.id).catch(() => {});
    this.onDisconnected();
  }

  /** Forget the paired pendant (to pair a different one). */
  async forget() {
    await this.disconnect();
    await SecureStore.deleteItemAsync(SAVED_KEY);
    this.set({ saved: null, status: null });
  }

  private u32bytes(v: number) {
    const b = new Uint8Array(4);
    putU32(b, 0, v);
    return [...b];
  }
  private async send(bytes: number[]) {
    if (!this.state.device) throw new Error('not connected');
    await this.manager.writeCharacteristicWithResponseForDevice(this.state.device.id, SVC, CTRL, toB64(new Uint8Array(bytes)));
  }

  // ---------------------------------------------------------------- incoming packets
  private onStatus(b: Uint8Array) {
    if (b.length < 20) return;
    const f = b[1];
    this.set({ status: {
      recording: !!(f & 1), sdOk: !!(f & 2), clockSet: !!(f & 4), charging: !!(f & 8), usbPower: !!(f & 16),
      battery: b[2], batteryMv: u16(b, 6), fileCount: u16(b, 4), freeMb: u32(b, 8), recSeconds: u32(b, 12),
    } });
  }

  private onData(b: Uint8Array) {
    switch (b[0]) {
      case 0x10:
        this.listWaiter?.items.push({ id: u32(b, 1), size: u32(b, 5), startEpoch: u32(b, 9), samples: u32(b, 13), recording: b[18] === 1 });
        break;
      case 0x11:
        if (this.listWaiter) { this.listWaiter.resolve(this.listWaiter.items); this.listWaiter = null; }
        break;
      case 0x21: {
        const r = this.read;
        if (!r) return;
        const off = u32(b, 1);
        r.lastPacket = Date.now();
        if (off !== r.expected) return; // lost a packet: we resume from r.expected when the pendant says "done"
        const chunk = b.subarray(5);
        r.buf.push(chunk);
        r.bufLen += chunk.length;
        r.expected += chunk.length;
        if (r.bufLen >= 64 * 1024) this.flushRead();
        if (this.state.sync) this.set({ sync: { ...this.state.sync, bytes: this.state.sync.bytes + chunk.length } });
        break;
      }
      case 0x22: {
        const r = this.read;
        if (!r) return;
        this.flushRead();
        if (r.expected >= r.size) {
          r.handle.close();
          r.resolve();
        } else {
          this.send([0x20, ...this.u32bytes(r.id), ...this.u32bytes(r.expected)]).catch((e) => r.reject(e));  // resume
        }
        break;
      }
      case 0x30:
        if (this.delWaiter && u32(b, 1) === this.delWaiter.id) { this.delWaiter.resolve(b[5] === 1); this.delWaiter = null; }
        break;
      case 0x7f:
        if (b[1] === 0x20 && this.read) this.read.reject(new Error(b[2] === 2 ? 'still recording' : 'read failed'));
        if (b[1] === 0x10 && this.listWaiter) { this.listWaiter.reject(new Error('sd card')); this.listWaiter = null; }
        break;
    }
  }

  private flushRead() {
    const r = this.read;
    if (!r || !r.bufLen) return;
    const all = new Uint8Array(r.bufLen);
    let p = 0;
    for (const c of r.buf) { all.set(c, p); p += c.length; }
    r.handle.writeBytesSync(all);
    r.buf = [];
    r.bufLen = 0;
  }

  // ---------------------------------------------------------------- commands
  async startRecording() { await this.send([0x02]); }
  async stopRecording() { await this.send([0x03]); }

  list(): Promise<PendantFile[]> {
    return new Promise((resolve, reject) => {
      this.listWaiter = { items: [], resolve, reject };
      const t = setTimeout(() => { if (this.listWaiter) { this.listWaiter = null; reject(new Error('timeout')); } }, 20000);
      this.send([0x10]).catch((e) => { clearTimeout(t); this.listWaiter = null; reject(e); });
    });
  }

  private download(f: PendantFile): Promise<File> {
    const file = newQueueFile(`pendant_${f.id}`);
    const handle = file.open();
    return new Promise<File>((resolve, reject) => {
      const watchdog = setInterval(() => {
        const r = this.read;
        if (r && Date.now() - r.lastPacket > 15000) {  // stalled: ask again from where we are
          r.lastPacket = Date.now();
          this.send([0x20, ...this.u32bytes(r.id), ...this.u32bytes(r.expected)]).catch(() => {});
        }
      }, 5000);
      const finish = (err?: Error) => {
        clearInterval(watchdog);
        this.read = null;
        if (err) { try { handle.close(); } catch {} file.delete(); reject(err); } else resolve(file);
      };
      this.read = { id: f.id, size: f.size, expected: 0, file, handle, buf: [], bufLen: 0, lastPacket: Date.now(),
        resolve: () => finish(), reject: (e) => finish(e) };
      this.send([0x20, ...this.u32bytes(f.id), ...this.u32bytes(0)]).catch((e) => finish(e));
    });
  }

  private remove(id: number): Promise<boolean> {
    return new Promise((resolve) => {
      this.delWaiter = { id, resolve };
      setTimeout(() => { if (this.delWaiter?.id === id) { this.delWaiter = null; resolve(false); } }, 8000);
      this.send([0x30, ...this.u32bytes(id)]).catch(() => resolve(false));
    });
  }

  /** Downloads every finished recording, queues it for upload, then frees space on the pendant. */
  async sync(): Promise<number> {
    if (this.syncing || !this.state.connected) return 0;
    this.syncing = true;
    let done = 0;
    try {
      const files = (await this.list()).filter((f) => !f.recording && f.size > 200);
      if (!files.length) { this.set({ lastSync: Date.now() }); return 0; }
      const totalBytes = files.reduce((n, f) => n + f.size, 0);
      this.set({ sync: { active: true, index: 0, total: files.length, bytes: 0, totalBytes } });
      for (const [i, f] of files.entries()) {
        this.set({ sync: { ...this.state.sync!, index: i + 1 } });
        const file = await this.download(f);
        const recordedAt = f.startEpoch || Math.floor(Date.now() / 1000 - f.samples / SAMPLE_RATE);
        enqueue(file, `pendant_${f.id}_${recordedAt}.wav`, { source: 'pendant', recordedAt });
        await this.remove(f.id);  // the phone has the whole file now
        done++;
      }
      this.set({ lastSync: Date.now() });
      this.msg(`✓ ${done} recording pendant se le li. Ab server par ja rahi hain.`);
    } catch (e: any) {
      this.msg(e?.message === 'disconnected' ? 'Sync beech mein ruk gaya (pendant door chala gaya). Agli baar wahin se hoga.' : 'Sync poora nahi hua. Thodi der baad apne aap dobara hoga.');
    } finally {
      this.syncing = false;
      this.set({ sync: null });
      if (done) uploadPending();
    }
    return done;
  }

  /** One background pass: connect if needed, sync, upload. */
  async autoSyncOnce() {
    if (!this.state.saved) return;
    if (!this.state.connected) await this.connectTo(this.state.saved.id, this.state.saved.name, true);
    if (this.state.connected) await this.sync();
    await uploadPending();
  }
}

export const pendant = new Pendant();
