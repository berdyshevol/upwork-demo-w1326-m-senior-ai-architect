'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { PROVIDERS, clearByok, loadByok, saveByok, type Provider } from '@/lib/llm';
import { Button, Card, CardContent, CardHeader } from '@/components/ui';

type RealProvider = Exclude<Provider, 'mock'>;

export default function SettingsPage() {
  const [provider, setProvider] = useState<RealProvider>('anthropic');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(PROVIDERS[0].models[0]);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    const b = loadByok();
    if (b && b.provider !== 'mock') {
      setProvider(b.provider);
      setApiKey(b.apiKey);
      setModel(b.model);
    }
  }, []);

  const p = PROVIDERS.find((x) => x.id === provider)!;

  function changeProvider(id: RealProvider) {
    setProvider(id);
    setModel(PROVIDERS.find((x) => x.id === id)!.models[0]);
    setMsg('');
  }

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <Card>
        <CardHeader>
          <h1 className="text-lg font-semibold">Bring your own key</h1>
          <p className="text-sm text-slate-600">
            Your key is stored only in this browser&apos;s localStorage and sent straight from your browser to the provider — never to this
            site&apos;s server. With a key, both candidates are models from your provider (your chosen model vs. a sibling model) and your model
            acts as the judge. Without a key, the workbench uses recorded Claude vs GPT answers and, when available, a slow shared judge.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <label htmlFor="provider" className="mb-1 block text-sm font-medium">Provider</label>
            <select
              id="provider"
              value={provider}
              onChange={(e) => changeProvider(e.target.value as RealProvider)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {PROVIDERS.map((x) => (
                <option key={x.id} value={x.id}>{x.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="apikey" className="mb-1 block text-sm font-medium">{p.label} API key</label>
            <input
              id="apikey"
              type="password"
              autoComplete="off"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={provider === 'anthropic' ? 'sk-ant-…' : provider === 'openai' ? 'sk-…' : 'AIza…'}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
            />
          </div>
          <div>
            <label htmlFor="model" className="mb-1 block text-sm font-medium">Model</label>
            <select id="model" value={model} onChange={(e) => setModel(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              {p.models.map((m, i) => (
                <option key={m} value={m}>{m}{i === 0 ? ' (default)' : ''}</option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-3">
            <Button
              onClick={() => {
                if (!apiKey.trim()) return setMsg('Paste a key first.');
                saveByok({ provider, apiKey: apiKey.trim(), model });
                setMsg('Saved. Live runs now go browser → ' + p.label + '.');
              }}
            >
              Save
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                clearByok();
                setApiKey('');
                setMsg('Key cleared from this browser.');
              }}
            >
              Clear
            </Button>
            <Link href="/" className="ml-auto text-sm text-slate-600 underline">Back to workbench</Link>
          </div>
          {msg && <p role="status" className="text-sm text-slate-700">{msg}</p>}
        </CardContent>
      </Card>
    </div>
  );
}
