// Upload queue: every recording (pendant or phone) is first saved in the app's documents folder,
// then uploaded. If there is no internet the file just waits; nothing is lost.
import { Directory, File, Paths, UploadType } from 'expo-file-system';
import { authHeaders, isSignedIn, loadSettings } from './api';

export type QueueMeta = { source: 'pendant' | 'phone'; title?: string; workspace?: string; recordedAt?: number };
type Listener = (s: { pending: number; uploading: boolean; message: string }) => void;

const dir = () => {
  const d = new Directory(Paths.document, 'pending');
  if (!d.exists) d.create();
  return d;
};
const listeners = new Set<Listener>();
let state = { pending: 0, uploading: false, message: '' };
const set = (p: Partial<typeof state>) => {
  state = { ...state, ...p };
  listeners.forEach((l) => l(state));
};

export function subscribeUploads(l: Listener): () => void {
  listeners.add(l);
  l(state);
  return () => listeners.delete(l);
}

function audioFiles(): File[] {
  return dir()
    .list()
    .filter((f): f is File => f instanceof File && !f.name.endsWith('.json') && !f.name.endsWith('.part'));
}

export function refreshCount() {
  set({ pending: audioFiles().length });
}

/** A new empty file inside the queue folder, for writing a download into (".part" until finished). */
export function newQueueFile(name: string): File {
  const f = new File(dir(), name + '.part');
  if (f.exists) f.delete();
  f.create();
  return f;
}

/** Marks a finished file as ready to upload and stores its details next to it. */
export function enqueue(file: File, finalName: string, meta: QueueMeta) {
  const target = new File(dir(), finalName);
  if (target.exists) target.delete();
  file.move(target);
  const side = new File(dir(), finalName + '.json');
  if (side.exists) side.delete();
  side.create();
  side.write(JSON.stringify(meta));
  refreshCount();
}

/** Moves a file recorded elsewhere (e.g. the phone recorder's folder) into the queue. */
export function enqueueExisting(uri: string, meta: QueueMeta) {
  const src = new File(uri);
  const name = `${meta.source}_${Date.now()}.${src.extension.replace('.', '') || 'm4a'}`;
  enqueue(src, name, meta);
}

async function readMeta(f: File): Promise<QueueMeta> {
  try {
    const side = new File(dir(), f.name + '.json');
    return side.exists ? (JSON.parse(await side.text()) as QueueMeta) : { source: 'phone' };
  } catch {
    return { source: 'phone' };
  }
}

let running: Promise<number> | null = null;

/** Uploads everything waiting. Returns how many were sent. Safe to call often. */
export function uploadPending(): Promise<number> {
  if (running) return running;
  running = (async () => {
    const s = await loadSettings();
    const files = audioFiles();
    set({ pending: files.length });
    if (!files.length) return 0;
    if (!isSignedIn(s)) {
      set({ message: 'Recording phone mein safe hai. Login karne ke baad apne aap chali jayegi.' });
      return 0;
    }
    set({ uploading: true, message: '' });
    let sent = 0;
    try {
      for (const f of files) {
        const meta = await readMeta(f);
        const q = new URLSearchParams({ source: meta.source });
        if (meta.title) q.set('title', meta.title);
        if (meta.workspace) q.set('workspace', meta.workspace);
        if (meta.recordedAt) q.set('recorded_at', String(Math.floor(meta.recordedAt)));
        const res = await f
          .createUploadTask(`${s.serverUrl}/upload?${q}`, {
            uploadType: UploadType.MULTIPART,
            fieldName: 'file',
            mimeType: f.name.endsWith('.wav') ? 'audio/wav' : 'audio/mp4',
            headers: authHeaders(s),
          })
          .uploadAsync();
        if (res.status >= 200 && res.status < 300) {
          f.delete();
          const side = new File(dir(), f.name + '.json');
          if (side.exists) side.delete();
          sent++;
          set({ pending: audioFiles().length });
        } else {
          set({ message: `Upload abhi nahi hua (${res.status}). Recording phone mein safe hai, thodi der baad apne aap try hoga.` });
          break;
        }
      }
      if (sent) set({ message: `✓ ${sent} recording bhej di. Notes kuch minute mein aa jayenge.` });
    } catch {
      set({ message: 'Internet nahi mil raha. Recording phone mein safe hai; internet aane par apne aap chali jayegi.' });
    } finally {
      set({ uploading: false, pending: audioFiles().length });
    }
    return sent;
  })().finally(() => {
    running = null;
  });
  return running;
}
