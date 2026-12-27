import Workbench from '@/components/Workbench';
import { decodeRun } from '@/lib/run';

export const dynamic = 'force-dynamic';

// The whole run lives in the URL token — no server memory, any instance can render it (ADR 0001).
export default async function SharedRun({ params }: { params: Promise<{ run: string }> }) {
  const { run } = await params;
  const decoded = await decodeRun(run);
  return <Workbench initialRun={decoded} shareError={!decoded} />;
}
