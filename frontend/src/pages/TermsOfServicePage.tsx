import LegalDocumentPage, { type LegalSection } from '../components/Legal/LegalDocumentPage';

const TERMS_SECTIONS: LegalSection[] = [
  {
    id: 'platform-scope',
    tag: 'Platform',
    title: 'Scope of service',
    paragraphs: [
      'KisanConnect is an agriculture market intelligence and farmer-to-buyer marketplace connecting wholesale buyers directly with verified farmers and APMC market benchmarks across India.',
    ],
    bullets: [
      'Public market views summarize wholesale commodity prices sourced from Government of India open data (data.gov.in AGMARKNET) and regional market benchmarks.',
      'Delivered pricing combines farm-gate rates, haulage distance, pooled shipment sharing, packaging, and doorstep or pickup options shown transparently prior to checkout.',
    ],
  },
  {
    id: 'accounts-usage',
    tag: 'Accounts',
    title: 'Account usage and responsibilities',
    paragraphs: [
      'You may register using email and password or Sign in with Google as a Farmer or Buyer. Users are responsible for maintaining accurate delivery districts, produce listings, and order details.',
    ],
    bullets: [
      'Automated abuse, credential stuffing, or unauthorized scraping of marketplace APIs is prohibited.',
      'Protect your credentials and update delivery locations promptly so distance-based shipping rates remain accurate.',
    ],
  },
  {
    id: 'payments-checkout',
    tag: 'Payments',
    title: 'Checkout, payments, and refunds',
    paragraphs: [
      'Orders support UPI, Card, and NetBanking checkout methods with server-verified totals and full itemized cost breakdowns.',
    ],
    bullets: [
      'Authorized payments settle against your order ID and update order payment status immediately upon gateway confirmation.',
      'Cancelling an eligible order restores lot inventory and processes a refund automatically.',
    ],
  },
  {
    id: 'market-availability',
    tag: 'Data & Availability',
    title: 'Market prices and stock availability',
    paragraphs: [
      'Wholesale APMC benchmark prices reflect reported modal, minimum, and maximum rates per quintal. Farm-direct inventory availability is updated in real time as orders are placed and fulfilled.',
    ],
  },
];

export default function TermsOfServicePage() {
  return (
    <LegalDocumentPage
      badge="Terms of Service"
      title="KisanConnect Terms of Service"
      subtitle="Operating rules, marketplace policies, and checkout terms governing use of KisanConnect."
      lastUpdated="December 7, 2026"
      siblingLink={{ to: '/privacy', label: 'Read Privacy Policy' }}
      sections={TERMS_SECTIONS}
      icon="terms"
    />
  );
}
