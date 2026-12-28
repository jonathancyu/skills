import { architecture, comparison, scope } from 'visualize-architecture'

const features = { label: 'Features desk', note: 'Publishes long reads and interviews.' }
const web = { label: 'Website', note: 'Carries breaking news and features.' }
const weekly = { label: 'Weekend edition', note: 'Collects feature stories every Sunday.' }

const original = scope('Distribution', {
  nodes: {
    news: { label: 'News desk', note: 'Files updates for the evening edition.' },
    features,
    web,
    evening: { label: 'Evening paper', note: 'Prints the daily news at 5 pm.' },
    weekly,
  },
  links: {
    update: { from: 'news', to: 'web' },
    press: { from: 'news', to: 'evening' },
    story: { from: 'features', to: 'web' },
    feature: { from: 'features', to: 'weekly' },
  },
})

const revised = scope('Distribution', {
  nodes: {
    news: { label: 'News desk', note: 'Sends updates as stories break.' },
    features,
    web,
    alerts: { label: 'News alerts', note: 'Notifies subscribers immediately.' },
    weekly,
  },
  links: {
    update: { from: 'news', to: 'web' },
    notify: { from: 'news', to: 'alerts' },
    story: { from: 'features', to: 'web' },
    feature: { from: 'features', to: 'weekly' },
  },
})

export default comparison(
  'Where stories go',
  architecture('Before', [original]),
  architecture('After', [revised]),
)
