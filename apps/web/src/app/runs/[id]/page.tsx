import { RunView } from '@/components/run-view';

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <RunView id={id} />
    </div>
  );
}
