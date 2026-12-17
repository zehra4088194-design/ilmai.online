import { LegalPage, type LegalBlock } from '@/components/legal/LegalPage';
export const dynamic='force-dynamic';
export const metadata={title:'Privacy Policy | Ilm AI',description:'How Ilm AI collects, uses, stores and shares personal information.'};

const blocks:LegalBlock[]=[
{heading:'Who this notice covers',paragraphs:[
'This notice applies to Ilm AI at ilmai.online and the Ilm AI Android application (package name online.ilmai.app). It covers account creation, chat, creative and educational tools, uploads, billing and support, and explains how information is handled on the website and in the mobile app.',
'Ilm AI is an AI workspace. Information you submit to a model or tool may need to be sent to the selected AI or infrastructure provider to complete your request.'
]},
{heading:'Information we process',bullets:[
'Account and profile details such as email address, name, account identifiers, login/session information, preferences and profile settings.',
'Prompts, chat messages, conversation titles, uploaded files, generated outputs and content you choose to save in your library or projects.',
'Usage and service data such as model selection, token/credit usage, generation status, request time, response time, error logs and payment/credit history.',
'Billing records such as plan, currency, amount, payment status, provider transaction reference and the contact details required to reconcile a payment. Complete card numbers and card security codes are handled by the payment provider, not stored by Ilm AI.',
'Support communications, feedback and information you choose to include in a support request.',
'On mobile, information from the photos, documents and files you select or capture, voice-to-text results you enter, and device or app information needed to deliver or troubleshoot the service. Advertising-related information is described separately below.'
]},
{heading:'How information is used',bullets:[
'To create and secure accounts, authenticate sessions and provide the features you request.',
'To route prompts and files to the AI model you choose, return results, save conversations and maintain your projects or library.',
'To calculate usage, apply credit balances, enforce plan limits, prevent fraud and abuse, and maintain payment and subscription records.',
'To send account, security, billing and service messages; to answer support requests; and to diagnose, maintain and improve reliability.',
'To comply with applicable legal obligations and respond to valid legal or security requests.'
]},
{heading:'AI models and other service providers',paragraphs:[
'When you submit content to an AI feature, the content needed to perform that request is sent to the selected model provider through the configured AI routing service. Depending on your selected model, that may include OpenRouter and the underlying model provider. Their own terms, privacy notices, retention settings and processing practices also apply. Review the provider information for the model you select before sending confidential information.',
'Ilm AI uses service providers for different operational purposes. These may include Supabase for authentication and database services, Backblaze B2 for file storage, Resend for transactional email, Paddle for international checkout and billing, PayPro for supported Pakistan wallet payments, and Cloudflare/E2B for infrastructure and isolated website-build processing. Providers receive only information needed for their service, subject to their respective roles and settings.',
'Payment providers process payment credentials and may collect billing, tax, identity or payment-method information directly. Ilm AI receives transaction and status information needed to grant credits, manage plan access, issue receipts and reconcile payments.'
]},
{heading:'Mobile app permissions and device storage',paragraphs:[
'The Android app requests camera access when you choose to photograph a question, note or other attachment. The system photo and document pickers let you choose which images or files to share. When you submit an attachment for an AI request or save it to your account, the selected content is transferred to our service and may be processed by the relevant storage and AI providers described above.',
'Microphone and speech-recognition access is requested when you use voice typing. Speech is handled by the device speech-recognition service, which may process audio remotely depending on the service and device settings. The app places the resulting text in the message composer. If you submit it, that text is treated as a chat prompt. Read-aloud features use the device text-to-speech service.',
'You can decline or revoke camera and microphone permissions in Android Settings. Features that require a permission may then be unavailable. The mobile app uses secure device storage for sign-in sessions and device storage for local preferences. Other account preferences may be synchronized with your online account.'
]},
{heading:'Android advertising and privacy choices',paragraphs:[
'Supported Android builds may use Google AdMob (the Google Mobile Ads SDK) to show a labelled banner to eligible signed-in free accounts. The current production build profile leaves live advertising disabled by default. Ad requests are made only when advertising is enabled, the account is eligible and the SDK permits a request. Paid accounts, administrators and accounts whose eligibility cannot be verified are excluded from these banners.',
'When advertising is enabled, Google may process network information such as IP address and approximate location derived from it, interactions with the app or advertisements, performance and diagnostic data, and permitted app or device identifiers. These data support ad delivery, measurement, security and invalid-traffic prevention. Details of how Google processes this information are in the linked Google notices.',
'The app is configured to request non-personalized advertising, use child-directed treatment and a G maximum ad-content rating, and exclude the Android advertising ID permission. This does not prevent every type of processing by the advertising provider. Google User Messaging Platform (UMP) is used to check consent requirements before initializing ads; where required, Settings offers Ad privacy options to revisit those choices. If the app cannot confirm permission to request ads, it does not request the banner.'
],links:[
{label:'Google Privacy Policy',href:'https://policies.google.com/privacy'},
{label:'How Google uses information from sites and apps',href:'https://policies.google.com/technologies/partner-sites'}
]},
{heading:'Mobile subscriptions, RevenueCat and Google Play',paragraphs:[
'The current Google Play production configuration displays your existing Ilm AI account, plan, credits and payment history. Live in-app subscription purchases through Google Play are not enabled in this configuration. Subscription status and the shared wallet remain managed by our account service.',
'RevenueCat is integrated for subscription testing in supported Android debug builds. When that test integration is used, RevenueCat receives an app user identifier, sandbox purchase and subscription records, and technical request information, which may include country inferred from IP address, to retrieve offerings, track test transactions and determine test entitlements. Sandbox purchases do not charge real money or activate a real Ilm AI subscription or wallet credit.',
'If live Google Play Billing is enabled in a future release, Google Play will process payment details and purchase transactions under its own terms and privacy notice. RevenueCat and Ilm AI may process the purchase identifiers or tokens, purchase history, product and subscription status needed to verify transactions, restore access, manage renewals and prevent fraud. Ilm AI does not receive your full card number or security code from Google Play. We will review and update this notice and the applicable store disclosures before enabling live purchases.'
],links:[
{label:'RevenueCat Privacy Policy',href:'https://www.revenuecat.com/privacy/'},
{label:'Google Privacy Policy',href:'https://policies.google.com/privacy'}
]},
{heading:'Where information is stored and international transfers',paragraphs:[
'Ilm AI relies on cloud, AI, email, file-storage and payment providers to deliver different parts of the service. Depending on the feature and provider selected, information may be processed in more than one country. Each provider is responsible for the infrastructure and locations covered by its own service, and its privacy notice explains its processing practices.',
'We aim to share only the information needed to complete the feature you request and to use providers with appropriate security and privacy controls. If you have a question about a particular model or service provider, contact us at contact@ilmai.online before submitting information you consider confidential.'
]},
{heading:'Retention and deletion',paragraphs:[
'Account information, saved content, uploaded assets and usage records are retained while needed to provide the service, maintain security and support your account. Some billing, transaction, fraud-prevention and audit records may be retained for longer where required for accounting, dispute handling, legal compliance or legitimate security needs.',
'You may request access, correction or deletion of personal information by emailing contact@ilmai.online. See the account deletion instructions below. Account deletion may not immediately remove records that must be retained for legal, payment, security or backup purposes. We will explain any relevant retention limits when responding to a request.'
]},
{heading:'Request account and data deletion',paragraphs:[
'To request deletion of your Ilm AI account and associated personal data, email contact@ilmai.online with the subject “Ilm AI account deletion request”. Use the email address associated with your account, if possible, and state that you want the account and associated data deleted. You can use the link below without signing in. We may ask you to verify account ownership before processing the request. Do not send passwords, verification codes or payment credentials.',
'Our support team handles deletion requests. They will confirm the scope of the request, including its effect on any linked Ilm AI Study account, shared wallet or active subscription, and explain any applicable retention requirements. Account deletion requests concern your account details, saved conversations, projects, uploaded content and other associated personal data. Records that must be kept for lawful billing, fraud prevention, security or other legal obligations may be retained for the required period. We will explain relevant exceptions and steps when responding to you. Uninstalling the app or signing out does not delete your online account.'
],links:[
{label:'Request account and associated data deletion by email',href:'mailto:contact@ilmai.online?subject=Ilm%20AI%20account%20deletion%20request'},
{label:'Contact and support',href:'/contact'}
]},
{heading:'Security',paragraphs:[
'Ilm AI uses access controls and technical safeguards intended to protect accounts, service credentials and stored information. No website, transmission or cloud service can be guaranteed completely secure. Use a strong unique password, keep account credentials private and avoid submitting passwords, payment-card details, sensitive identity numbers or confidential third-party information to AI prompts.'
]},
{heading:'Cookies and local browser storage',paragraphs:[
'Ilm AI uses essential browser storage needed for authentication, session continuity and application preferences. The app also stores appearance preferences in browser local storage. Paddle, PayPro or other external services may use their own cookies or similar technologies when you visit their checkout or hosted payment pages. See the Cookies page for more details.'
]},
{heading:'Children and education use',paragraphs:[
'Ilm AI may be used for educational purposes, but accounts should be created and managed by people who are legally able to accept the applicable terms. Where a child needs to use the service, a parent, guardian or responsible educational institution should review these terms and supervise the child’s use. Do not submit a student’s sensitive personal information unless you are authorised to do so. See the Android advertising section above for the age-related advertising safeguards used when ads are enabled.'
]},
{heading:'Your choices and privacy requests',bullets:[
'You can choose which AI model or tool to use and whether to submit a particular prompt or file.',
'You can avoid saving sensitive material in conversations and remove content where the product provides that control.',
'You may request access, correction, deletion or clarification by emailing contact@ilmai.online. Include the account email and enough detail to identify the request, but do not send passwords or full payment credentials.'
]},
{heading:'Changes and contact',paragraphs:[
'We may update this notice when the service, providers or legal requirements change. The latest version will be published at this URL with its updated date. For privacy questions or requests, email contact@ilmai.online. We may ask you to verify account ownership before providing account-specific information or making changes.'
]}
];
export default function Page(){return <LegalPage title="Privacy Policy" description="This notice covers the Ilm AI website and Android app, including the information we process, service providers, advertising, billing, permissions and how to request deletion." lastUpdated="17 December 2026" blocks={blocks}/>;}
