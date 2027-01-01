'use client';

import { useEffect, useMemo, useState } from 'react';
import { Image as ImageIcon, Video, Search, RefreshCw, Star, Loader2 } from 'lucide-react';
import { Switch } from '@/components/ui/Switch';
import { api } from '@/lib/client-api';
import { useToast } from '@/components/providers';

type MediaMode = 'image' | 'video';
type MediaAdminModel = {
  id: string;
  name: string;
  description: string;
  provider: string;
  release: string;
  features: string[];
  enabled: boolean;
  isDefault: boolean;
  canEnable?:boolean;
  configuredAllowed?:boolean;
  statusDetail?:string;
};
type CatalogResponse = { image: MediaAdminModel[]; video: MediaAdminModel[]; refreshedAt: string; providers?:Record<MediaMode,string>; mediaHealth?:{status:'ready'|'not-ready'|'unreachable';workerLimitUsd:number|null;providerLimitUsd:number|null}|null };

export function MediaModelsAdmin() {
  const [mode, setMode] = useState<MediaMode>('image');
  const [catalog, setCatalog] = useState<CatalogResponse>({ image: [], video: [], refreshedAt: '' });
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const toast = useToast();

  async function load(force = false) {
    if (force) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const data = await api<CatalogResponse>('/api/admin/media-models' + (force ? '?refresh=1' : ''), 'GET');
      setCatalog(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load media models');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useEffect(() => { void load(); }, []);

  const models = catalog[mode] ?? [];
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return models.filter((model) => !q ||
      model.name.toLowerCase().includes(q) ||
      model.id.toLowerCase().includes(q) ||
      model.provider.toLowerCase().includes(q) ||
      model.description.toLowerCase().includes(q));
  }, [models, query]);
  const enabledCount = models.filter((model) => model.enabled).length;
  const verifiedCount = models.filter(model=>model.canEnable!==false).length;
  const openRouter=catalog.providers?.[mode]==='openrouter';

  async function setEnabled(model: MediaAdminModel, enabled: boolean) {
    if(enabled&&model.canEnable===false)return;
    setBusyId(model.id);
    const previous = catalog;
    setCatalog((current) => ({
      ...current,
      [mode]: current[mode].map((item) => item.id === model.id
        ? { ...item, configuredAllowed: enabled, enabled, isDefault: enabled ? item.isDefault : false }
        : item),
    }));
    try {
      await api('/api/admin/media-models', 'PATCH', {
        action: 'set-enabled', mode, modelId: model.id, enabled,
      });
      toast(enabled ? 'Model allowlisted' : 'Model disabled', 'ok');
    } catch (e) {
      setCatalog(previous);
      toast(e instanceof Error ? e.message : 'Could not update model', 'err');
    } finally { setBusyId(null); }
  }

  async function setDefault(model: MediaAdminModel) {
    if(model.canEnable===false)return;
    setBusyId(model.id);
    const previous = catalog;
    setCatalog((current) => ({
      ...current,
      [mode]: current[mode].map((item) => ({
        ...item,
        enabled: item.id === model.id ? true : item.enabled,
        configuredAllowed: item.id===model.id?true:item.configuredAllowed,
        isDefault: item.id === model.id,
      })),
    }));
    try {
      await api('/api/admin/media-models', 'PATCH', {
        action: 'set-default', mode, modelId: model.id,
      });
      toast('Default ' + mode + ' model saved', 'ok');
    } catch (e) {
      setCatalog(previous);
      toast(e instanceof Error ? e.message : 'Could not set default model', 'err');
    } finally { setBusyId(null); }
  }

  return (
    <section className="mt-8 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold">Image &amp; video models</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            All models discovered from the configured provider are listed here. OpenRouter entries need a reviewed request workflow, pinned provider and verified pricing before they can be allowlisted. Allowlisting a model does not turn on paid generation.
          </p>
        </div>
        <button className="btn-outline" onClick={() => load(true)} disabled={loading || refreshing}>
          {refreshing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          Refresh catalogue
        </button>
      </div>

      {catalog.mediaHealth && (
        <div className="card space-y-1 p-3 text-sm">
          <p className="font-semibold">Dedicated OpenRouter media key: {catalog.mediaHealth.status==='ready'?'Daily budget verified':catalog.mediaHealth.status==='not-ready'?'Not ready':'Health check unavailable'}</p>
          <p className="text-muted-foreground">{catalog.mediaHealth.status==='ready'?'Verified daily cap: $'+catalog.mediaHealth.providerLimitUsd+'; Worker cap: $'+catalog.mediaHealth.workerLimitUsd+'. This is not a generation test.':'Check that the separate media key has a positive daily reset limit no greater than the Worker cap, available balance, and valid credentials. No paid request was sent.'}</p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button className={mode === 'image' ? 'btn-primary' : 'btn-outline'} onClick={() => setMode('image')}>
          <ImageIcon className="h-4 w-4" /> Image models ({catalog.image.length})
        </button>
        <button className={mode === 'video' ? 'btn-primary' : 'btn-outline'} onClick={() => setMode('video')}>
          <Video className="h-4 w-4" /> Video models ({catalog.video.length})
        </button>
        <span className="text-xs text-muted-foreground">{openRouter?enabledCount+' allowlisted · '+verifiedCount+' verified · '+models.length+' discovered':enabledCount+' of '+models.length+' enabled'}</span>
      </div>

      <div className="card space-y-3 p-3">
        <div className="relative">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <input className="input !pl-9" placeholder="Search by model, provider or ID…" value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>

        {loading && <div className="py-8 text-center text-sm text-muted-foreground">Loading media model catalogue…</div>}
        {error && (
          <div className="rounded-xl border border-warning/30 bg-warning/10 p-4 text-sm">
            <p className="font-semibold">Media catalogue unavailable</p>
            <p className="mt-1 text-muted-foreground">{error}</p>
            <p className="mt-2 text-muted-foreground">Check the configured provider and the signed AI Router Worker, then refresh this catalogue.</p>
            <button className="btn-outline mt-3" onClick={() => load(true)} disabled={refreshing}>Try again</button>
          </div>
        )}
        {!loading && !error && (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="bg-muted/60 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2.5">Model</th>
                    <th className="px-3">Provider</th>
                    <th className="px-3">Availability</th>
                    <th className="px-3 text-center">Default</th>
                    <th className="px-3 text-right">{openRouter?'Allowlisted':'Enabled'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {shown.map((model) => (
                    <tr key={model.id} className={model.enabled ? '' : 'opacity-60'}>
                      <td className="px-3 py-3">
                        <p className="font-semibold">{model.name}</p>
                        <p className="text-xs text-muted-foreground">{model.id}</p>
                        {model.description && <p className="mt-1 max-w-xl text-xs text-muted-foreground">{model.description}</p>}
                      </td>
                      <td className="px-3 whitespace-nowrap">{model.provider}</td>
                      <td className="px-3"><p className="font-semibold">{model.release || 'Available'}</p>{model.statusDetail&&<p className="mt-1 min-w-[180px] max-w-[280px] text-xs text-muted-foreground">{model.statusDetail}</p>}</td>
                      <td className="px-3 text-center">
                        <button
                          type="button"
                          aria-label={'Set ' + model.name + ' as default'}
                          title="Set as default model"
                          disabled={!model.enabled || model.canEnable===false || busyId !== null}
                          onClick={() => setDefault(model)}
                          className="rounded-lg p-2 transition hover:bg-muted disabled:cursor-not-allowed"
                        >
                          <Star className={'mx-auto h-4 w-4 ' + (model.isDefault ? 'fill-primary text-primary' : 'text-muted-foreground/50')} />
                        </button>
                      </td>
                      <td className="px-3 text-right">
                        <Switch checked={model.configuredAllowed??model.enabled} disabled={busyId!==null||(model.canEnable===false&&!model.configuredAllowed)} onChange={(value) => setEnabled(model, value)} label={'Enable ' + model.name} />
                      </td>
                    </tr>
                  ))}
                  {shown.length === 0 && <tr><td colSpan={5} className="px-3 py-8 text-center text-muted-foreground">No models match your search.</td></tr>}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">Models with unreviewed pricing or unsupported workflows are shown but remain locked. A configured model that loses verification can be disabled here. Admin accounts are catalogue-preview only; they cannot submit a paid generation request. Paid public access and an authorized non-admin paid-plan test account are separate controls.</p>
          </>
        )}
      </div>
    </section>
  );
}
