'use client';

import { useState } from 'react';
import { Database, RefreshCw, Save, Trash2, X } from 'lucide-react';

interface CacheStats {
  enabled: boolean;
  ttlDays: number;
  entryCount: number;
  totalSizeBytes: number;
  newestEntryAt: string | null;
}

const PRESET_DAYS = [
  { label: '1 Hari', value: 1 },
  { label: '3 Hari', value: 3 },
  { label: '7 Hari (1 Minggu)', value: 7 },
  { label: '14 Hari', value: 14 },
  { label: '30 Hari', value: 30 },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function CacheSettingsButton({ onCacheCleared }: { onCacheCleared?: () => void }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [ttlDays, setTtlDays] = useState(7);
  const [stats, setStats] = useState<CacheStats | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const loadSettings = async () => {
    setLoading(true);
    setMessage(null);
    try {
      const res = await fetch('/api/v1/cache/settings', { cache: 'no-store' });
      const json = (await res.json()) as { data?: CacheStats };
      if (json.data) {
        setStats(json.data);
        setEnabled(json.data.enabled);
        setTtlDays(json.data.ttlDays);
      }
    } catch {
      setMessage('Gagal memuat pengaturan cache');
    } finally {
      setLoading(false);
    }
  };

  const handleOpen = () => {
    setOpen(true);
    void loadSettings();
  };

  const handleSave = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch('/api/v1/cache/settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled, ttlDays }),
      });
      const json = (await res.json()) as { data?: CacheStats };
      if (json.data) {
        setStats(json.data);
        setMessage(`Pengaturan cache disimpan (${json.data.enabled ? `Aktif, ${json.data.ttlDays} hari` : 'Nonaktif'}).`);
      }
    } catch {
      setMessage('Gagal menyimpan pengaturan cache');
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    setClearing(true);
    setMessage(null);
    try {
      const res = await fetch('/api/v1/cache/settings', { method: 'DELETE' });
      const json = (await res.json()) as { data?: CacheStats & { deletedCount?: number } };
      if (json.data) {
        setStats(json.data);
        setMessage(`Cache dibersihkan (${json.data.deletedCount ?? 0} file). Memuat ulang data terbaru...`);
        onCacheCleared?.();
      }
    } catch {
      setMessage('Gagal membersihkan cache');
    } finally {
      setClearing(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleOpen}
        title="Pengaturan Cache API (Default 1 Minggu)"
        aria-label="Pengaturan Cache API"
        className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-semibold text-slate-300 hover:bg-white/10 hover:text-white transition-colors"
      >
        <Database size={14} className="text-emerald-400" />
        <span className="hidden sm:inline">Cache</span>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-white/10 bg-neutral-900 p-5 text-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Database size={18} className="text-emerald-400" />
                <h2 className="text-base font-bold">Pengaturan Cache API</h2>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg p-1 text-neutral-400 hover:bg-white/10 hover:text-white"
                aria-label="Tutup"
              >
                <X size={18} />
              </button>
            </div>

            {loading ? (
              <div className="py-8 text-center text-sm text-neutral-400">Memuat pengaturan...</div>
            ) : (
              <div className="space-y-4">
                <label className="flex items-center justify-between rounded-xl border border-white/10 bg-white/5 px-3.5 py-3 cursor-pointer">
                  <div>
                    <div className="text-sm font-semibold">Aktifkan Cache Lokal</div>
                    <div className="text-xs text-neutral-400">
                      Simpan katalog, detail, & daftar episode di disk agar hemat API call
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                    className="h-4 w-4 accent-emerald-500"
                  />
                </label>

                <div>
                  <label className="block text-xs font-semibold text-neutral-300 mb-2">
                    Durasi Simpan Cache (otomatis call API ulang setelah habis)
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {PRESET_DAYS.map((preset) => (
                      <button
                        key={preset.value}
                        type="button"
                        onClick={() => setTtlDays(preset.value)}
                        className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                          ttlDays === preset.value
                            ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300'
                            : 'border-white/10 bg-white/5 text-neutral-300 hover:bg-white/10'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                {stats && (
                  <div className="rounded-xl border border-white/10 bg-black/40 p-3 text-xs text-neutral-300 space-y-1">
                    <div className="flex justify-between">
                      <span className="text-neutral-400">File cache tersimpan:</span>
                      <span className="font-semibold">{stats.entryCount} file ({formatBytes(stats.totalSizeBytes)})</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-neutral-400">Status aktif:</span>
                      <span className="font-semibold text-emerald-400">
                        {stats.enabled ? `Aktif (${stats.ttlDays} hari)` : 'Nonaktif'}
                      </span>
                    </div>
                  </div>
                )}

                {message && (
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                    {message}
                  </div>
                )}

                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={handleSave}
                    disabled={saving}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-4 py-2.5 text-xs font-bold text-white transition-colors disabled:opacity-60"
                  >
                    <Save size={14} />
                    {saving ? 'Menyimpan...' : 'Simpan Cache'}
                  </button>
                  <button
                    type="button"
                    onClick={handleClear}
                    disabled={clearing}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-red-500/40 bg-red-600/20 hover:bg-red-600/30 px-3.5 py-2.5 text-xs font-bold text-red-300 transition-colors disabled:opacity-60"
                    title="Hapus semua cache & ambil data baru dari API"
                  >
                    {clearing ? <RefreshCw size={14} className="animate-spin" /> : <Trash2 size={14} />}
                    Reset
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
