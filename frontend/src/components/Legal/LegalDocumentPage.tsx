import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { FileText, Mail, ShieldCheck } from 'lucide-react';

export interface LegalSection {
  id: string;
  tag: string;
  title: string;
  paragraphs: string[];
  bullets?: string[];
}

interface LegalDocumentPageProps {
  badge: string;
  title: string;
  subtitle: string;
  lastUpdated: string;
  siblingLink: { to: string; label: string };
  sections: LegalSection[];
  icon?: 'privacy' | 'terms';
  footerNote?: ReactNode;
}

/**
 * Shared restrained document layout derived from the KisanConnect legal Stitch design:
 * quiet neutral surfaces, sticky section index, 68ch reading column, and single emerald accent.
 */
export default function LegalDocumentPage({
  badge,
  title,
  subtitle,
  lastUpdated,
  siblingLink,
  sections,
  icon = 'privacy',
  footerNote,
}: LegalDocumentPageProps) {
  const Icon = icon === 'privacy' ? ShieldCheck : FileText;

  return (
    <div className="bg-gray-50 min-h-[calc(100vh-4rem)] py-10">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl mb-8">
          <div className="inline-flex items-center gap-2 text-xs font-medium text-green-800 bg-green-50 border border-green-200 rounded-md px-2.5 py-1 mb-3">
            <Icon className="w-4 h-4 shrink-0" strokeWidth={1.5} />
            <span>{badge}</span>
          </div>
          <h1 className="text-3xl font-semibold tracking-tight text-gray-900 mb-2">{title}</h1>
          <p className="text-sm text-gray-600 leading-relaxed">{subtitle}</p>
          <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-gray-500">
            <span>Last updated: {lastUpdated}</span>
            <Link to={siblingLink.to} className="text-green-700 hover:underline font-medium">
              {siblingLink.label}
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <aside className="lg:col-span-4 xl:col-span-3 lg:sticky lg:top-20">
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <h2 className="text-sm font-medium text-gray-900 mb-3 px-2">Contents</h2>
              <nav aria-label="Document sections" className="flex flex-col gap-1">
                {sections.map((section, idx) => (
                  <a
                    key={section.id}
                    href={`#${section.id}`}
                    className={`px-3 py-2 rounded-lg text-xs font-medium border-l-2 transition-colors ${
                      idx === 0
                        ? 'border-green-700 text-green-800 bg-gray-50'
                        : 'border-transparent text-gray-600 hover:text-gray-900 hover:bg-gray-50'
                    }`}
                  >
                    {idx + 1}. {section.title}
                  </a>
                ))}
              </nav>
            </div>
          </aside>

          <div className="lg:col-span-8 xl:col-span-9 flex flex-col gap-6">
            {sections.map((section, idx) => (
              <section
                key={section.id}
                id={section.id}
                className="scroll-mt-24 max-w-[68ch] w-full bg-white border border-gray-200 rounded-xl p-6 sm:p-8"
              >
                <div className="flex items-center justify-between gap-4 pb-4 mb-5 border-b border-gray-100">
                  <h2 className="text-lg font-medium text-gray-900">
                    {idx + 1}. {section.title}
                  </h2>
                  <span className="text-xs font-medium text-gray-600 bg-gray-50 border border-gray-200 rounded-md px-2.5 py-1 shrink-0">
                    {section.tag}
                  </span>
                </div>

                <div className="space-y-4 text-sm text-gray-700 leading-relaxed">
                  {section.paragraphs.map((p) => (
                    <p key={p}>{p}</p>
                  ))}
                  {section.bullets && section.bullets.length > 0 && (
                    <ul className="list-disc pl-5 space-y-1.5 text-sm text-gray-700">
                      {section.bullets.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>
            ))}

            <section className="max-w-[68ch] w-full bg-white border border-gray-200 rounded-xl p-6">
              <div className="flex items-start gap-3">
                <Mail className="w-4 h-4 text-green-700 mt-0.5 shrink-0" strokeWidth={1.5} />
                <div className="text-sm text-gray-700 leading-relaxed">
                  <p className="font-medium text-gray-900 mb-1">Contact & data requests</p>
                  <p>
                    Questions about these policies or account deletion requests can be sent to{' '}
                    <a href="mailto:bharathbalaji052@gmail.com" className="text-green-700 hover:underline font-medium">
                      bharathbalaji052@gmail.com
                    </a>
                    .
                  </p>
                  {footerNote}
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
