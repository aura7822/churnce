/** Terms of Service and Data Collection Consent shown during setup. Plain structured text so the wording can be reviewed by counsel in one place. */
export interface Clause { h: string; p: string }
export const TERMS_VERSION = "2026-12";
export const TERMS: Clause[] = [
  { h: "1. Who may use Churnce", p: "You may connect only websites you own or are authorised in writing to monitor. You are responsible for every website you connect and for everyone you give access to." },
  { h: "2. What the service does", p: "The extension observes how visitors move through your website and reports friction signals, performance figures and, if you allow it, transaction outcomes to your Churnce dashboard, where they are analysed to help you reduce customer churn." },
  { h: "3. Accounts and credentials", p: "Each role (data analyst, developer, website owner) can be created once per website. You receive a website ID and a random password once. Keep them private: you are responsible for activity under them. Lost passwords cannot be recovered." },
  { h: "4. Plans and payment", p: "Every website starts with a 30-day free plan. Ruby and Gold unlock additional features and are priced in Kenya shillings (KES). When a paid period ends, paid features lock until you renew. Prices and features may change with notice." },
  { h: "5. Acceptable use", p: "You must not use Churnce to collect personal or sensitive data, to monitor people without notice where the law requires it, to attack or overload a system, or to break any law. We may suspend, blacklist or remove a website that does." },
  { h: "6. Suspension and removal", p: "An administrator may stop a website's activity, remove its captured data, or blacklist it. The platform can also be paused as a whole for maintenance or safety." },
  { h: "7. Availability and liability", p: "The service is provided as is. Insights are decision support, not advice. To the extent the law allows, Churnce is not liable for indirect or consequential loss." },
];
export const DATA_CONSENT: Clause[] = [
  { h: "What is collected", p: "A random per-visit session id; page routes; element categories; timings, load and layout performance; device class and viewport; connection type; referrer category; counts of scripts that failed; scroll depth and time on page; commerce signals such as prices, currency, cart size and which payment methods are offered." },
  { h: "Customer emails (contacts)", p: "If you tick this optional box, the extension reports an email address only when your own page exposes it (a data-churnce-email element, a churnce:customer-email meta tag or a mailto link in an account area). Nothing typed into a form is read. An address on its own never allows an email to be sent: the customer must have opted in." },
  { h: "Transactions (finance)", p: "When a page confirms or fails a payment, the extension may report the type, status, amount, currency, payment-method category and failure reason, with the site's own opaque reference, to power the liquidity and finance views." },
  { h: "What is never collected", p: "Keystrokes, form values, passwords, card or account numbers, payer names, emails, addresses, cookie names or values, page text, or any other personal or sensitive information. This is enforced in the extension before anything leaves the browser." },
  { h: "Your visitors", p: "You confirm that visitors are informed about this monitoring wherever the law requires (for example in your privacy notice). Data is anonymous usage data and is not sold." },
  { h: "Control", p: "You can switch monitoring off at any time from the extension, and an administrator can stop or remove a website's data. Consent covers the website you are authorising and lasts until you withdraw it." },
];
