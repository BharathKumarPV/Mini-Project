import LegalDocumentPage, { type LegalSection } from '../components/Legal/LegalDocumentPage';

const TERMS_SECTIONS: LegalSection[] = [
  {
    id: 'platform-scope',
    tag: 'Platform',
    title: 'Scope of service',
    paragraphs: [
      'KisanConnect is an agriculture market intelligence and farmer-to-buyer marketplace application designed to improve price transparency across Indian APMC mandis.',
    ],
    bullets: [
      'Public market views summarize wholesale commodity prices sourced from Government of India open data (data.gov.in AGMARKNET) when configured, or clearly labelled [DEMO] seed datasets.',
      'Landed-price breakdowns combine base farm gate rates, haulage distance estimates, batch pooling estimates, packaging, last-mile, and platform assumptions that are exposed transparently before order confirmation.',
    ],
  },
  {
    id: 'accounts-usage',
    tag: 'Accounts',
    title: 'Account usage and responsibilities',
    paragraphs: [
      'You may register using email and password or Sign in with Google as a Farmer or Buyer. Users are responsible for the accuracy of their profile location, commodity quantities, unit pricing, and order actions.',
    ],
    bullets: [
      'Automated abuse, credential stuffing, or unauthorized scraping of authenticated APIs is prohibited.',
      'Please avoid reusing sensitive personal passwords when evaluating hosted preview or student project deployments.',
    ],
  },
  {
    id: 'payments-test-mode',
    tag: 'Payments',
    title: 'Test-mode checkout and refunds',
    paragraphs: [
      'Unless live merchant payment keys are explicitly provisioned by the deployment operator, KisanConnect operates payment workflows in TEST_GATEWAY (Test Mode INR).',
    ],
    bullets: [
      'Test-mode UPI, Card, and NetBanking authorizations verify HMAC-SHA256 signatures and record ACID-protected payment states locally; no real bank debit or real-money settlement occurs.',
      'Cancelling an eligible order restores lot stock and transitions captured test-mode payments to Refunded atomically.',
    ],
  },
  {
    id: 'service-limits',
    tag: 'Disclaimers',
    title: 'Disclaimers and unbuilt integrations',
    paragraphs: [
      'KisanConnect is provided as-is for evaluation and demonstration. External logistics dispatch, live shipment GPS tracking, physical collection centres, route optimisation, price forecasting, and B2B/FPO onboarding are not active commercial services.',
    ],
  },
];

export default function TermsOfServicePage() {
  return (
    <LegalDocumentPage
      badge="Terms of Service"
      title="KisanConnect Terms of Service"
      subtitle="Operating rules, market data disclaimers, and test-mode transaction terms governing use of KisanConnect."
      lastUpdated="December 7, 2026"
      siblingLink={{ to: '/privacy', label: 'Read Privacy Policy' }}
      sections={TERMS_SECTIONS}
      icon="terms"
    />
  );
}
