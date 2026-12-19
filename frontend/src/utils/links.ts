export const DOCS_URL = 'https://github.com/zxr19980213/MailWeft'
const sections: Record<string, string> = {
  'guide/': 'guide', 'faq/': 'faq', 'install/': 'install', 'oauth/': 'oauth', 'api/': 'api',
}
export const docsUrl = (slug = '') => sections[slug]
  ? `${DOCS_URL}/blob/main/docs/guide.md#${sections[slug]}`
  : DOCS_URL
