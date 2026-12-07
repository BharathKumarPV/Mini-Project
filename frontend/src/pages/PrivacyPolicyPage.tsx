import LegalDocumentPage, { type LegalSection } from '../components/Legal/LegalDocumentPage';

const PRIVACY_SECTIONS: LegalSection[] = [
  {
    id: 'account-data',
    tag: 'Accounts',
    title: 'Information we collect',
    paragraphs: [
      'KisanConnect collects only the account, profile, and marketplace information required to connect farmers and wholesale buyers and display mandi price comparisons.',
    ],
    bullets: [
      'Account identity: full name, email address, role (Farmer or Buyer), and optional mobile number.',
      'Location metadata: state, district, village or business name, and optional coordinates used to calculate haulage distance and regional market reference prices.',
      'Marketplace and order records: produce listings, landed-price quotes, pooled batch allocations, test-mode payment records, reviews, and price alert preferences.',
    ],
  },
  {
    id: 'google-signin',
    tag: 'OAuth 2.0',
    title: 'How Google Sign-In works',
    paragraphs: [
      'When you choose Continue with Google on KisanConnect, authentication uses Google Identity Services. The backend verifies the signed Google ID token directly against Google public keys and configured Client ID.',
    ],
    bullets: [
      'Requested identity claims: verified email address, display name, unique Google subject identifier (sub), and optional profile picture URL.',
      'No access to private Google Workspace services: KisanConnect does not request, read, or modify Gmail messages, Google Drive files, Google Calendar events, or contacts.',
      'New Google sign-ins complete a short inline onboarding step to select a Farmer or Buyer role and regional location before an account is created.',
    ],
  },
  {
    id: 'sessions-security',
    tag: 'Security',
    title: 'Sessions, security, and data use',
    paragraphs: [
      'Authenticated browser sessions store a signed JSON Web Token (JWT) in browser localStorage so API requests remain authenticated across page navigation.',
    ],
    bullets: [
      'Password-based accounts use salted bcrypt hashing; passwords are never stored in plain text or shared in API responses.',
      'HTTP security headers (Helmet), CORS origin allow-listing, and per-IP rate limiting protect authentication endpoints.',
      'Account information is used strictly to operate KisanConnect features and is never sold to third-party advertisers.',
    ],
  },
  {
    id: 'data-retention',
    tag: 'Retention',
    title: 'Retention and account requests',
    paragraphs: [
      'Hosted preview environments may store evaluation data temporarily or across deployments depending on the configured database environment. To request deletion or updates for an account created with your email, contact the developer support address below.',
    ],
  },
];

export default function PrivacyPolicyPage() {
  return (
    <LegalDocumentPage
      badge="Privacy Policy"
      title="KisanConnect Privacy Policy"
      subtitle="Transparent summary of the account details, Google Sign-In claims, and marketplace records processed by KisanConnect."
      lastUpdated="December 7, 2026"
      siblingLink={{ to: '/terms', label: 'Read Terms of Service' }}
      sections={PRIVACY_SECTIONS}
      icon="privacy"
    />
  );
}
