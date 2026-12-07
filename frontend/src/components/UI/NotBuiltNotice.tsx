import { Construction } from 'lucide-react';

import { NOT_BUILT } from '../../lib/notBuilt';

export default function NotBuiltNotice({ compact = false }: { compact?: boolean }) {
  return (
    <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs text-gray-600">
      <div className="flex items-center gap-1.5 font-medium text-gray-700 mb-1">
        <Construction className="w-3.5 h-3.5" /> Not built in this version
      </div>
      {compact ? (
        <p>{NOT_BUILT.join(' · ')}</p>
      ) : (
        <ul className="list-disc list-inside space-y-0.5">
          {NOT_BUILT.map((n) => <li key={n}>{n}</li>)}
        </ul>
      )}
    </div>
  );
}
