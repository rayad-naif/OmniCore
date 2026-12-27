import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { Boot } from './shared';
import { ProductsTab, PromotionsTab } from './Catalog';
import { ExpiryTab, PurchasingTab, StockTab } from './Inventory';
import { ReportsTab, SalesTab, SetupTab } from './Admin';
import { PosSection } from './PosSection';
import { Terminal } from './Terminal';
import { CampaignsSection } from '../CampaignsSection';
import { CalendarsSection } from '../CalendarsSection';
import { CommunitiesSection } from '../CommunitiesSection';
import { TeamChatSection } from '../TeamChatSection';
import { DeliveryBadge, PhoneChannelsSection } from '../PhoneChannels';
import { MetaSection } from '../MetaSection';
import { AdsSection } from '../AdsSection';
import { CrmSection } from '../CrmSection';
import { WorkflowsSection } from '../WorkflowsSection';
import { SitesSection } from '../SitesSection';

const authFetch = async () => new Response('[]', { status: 200 });
const boot: Boot = {
  settings: {
    currency: 'pkr',
    rounding_step: 0,
    scale_prefixes: '20,21',
    scale_item_digits: 5,
    scale_mode: 'weight',
    allow_negative_stock: true,
    receipt_note: '',
  },
  outlets: [
    {
      id: 'o1',
      name: 'Gulberg',
      code: 'GLB',
      kind: 'pharmacy',
      address: '',
      phone: '',
      tax_number: '',
      tax_inclusive: true,
      receipt_header: '',
      receipt_footer: '',
      active: true,
      registers: [{ id: 'r1', name: 'Till 1', outlet_id: 'o1' }],
      staff: [],
    },
    {
      id: 'o2',
      name: 'DHA',
      code: 'DHA',
      kind: 'grocery',
      address: '',
      phone: '',
      tax_number: '',
      tax_inclusive: true,
      receipt_header: '',
      receipt_footer: '',
      active: true,
      registers: [{ id: 'r2', name: 'Till 1', outlet_id: 'o2' }],
      staff: [],
    },
  ],
  categories: [{ id: 'c1', name: 'Medicines' }],
  manager_of: ['o1', 'o2'],
  is_admin: true,
  units: ['pcs', 'kg'],
};

describe('POS pages render', () => {
  it.each([
    [
      'Products',
      <ProductsTab
        key="p"
        authFetch={authFetch}
        boot={boot}
        canEdit
        reloadBoot={() => {}}
      />,
      'New product',
    ],
    [
      'Promotions',
      <PromotionsTab key="pr" authFetch={authFetch} boot={boot} canEdit />,
      'New promotion',
    ],
    [
      'Stock',
      <StockTab key="s" authFetch={authFetch} boot={boot} canEdit />,
      'Receive stock',
    ],
    [
      'Expiry',
      <ExpiryTab key="e" authFetch={authFetch} boot={boot} />,
      'Expiring batches',
    ],
    [
      'Purchasing',
      <PurchasingTab key="pu" authFetch={authFetch} boot={boot} />,
      'Purchase orders',
    ],
    [
      'Sales',
      <SalesTab key="sa" authFetch={authFetch} boot={boot} registerId="r1" />,
      'Receipt',
    ],
    [
      'Reports',
      <ReportsTab key="r" authFetch={authFetch} boot={boot} />,
      'All outlets',
    ],
    [
      'Setup',
      <SetupTab
        key="se"
        authFetch={authFetch}
        boot={boot}
        reloadBoot={() => {}}
      />,
      'POS settings',
    ],
    [
      'Terminal',
      <Terminal
        key="t"
        authFetch={authFetch}
        boot={boot}
        outlet={boot.outlets[0]}
        registerId="r1"
        setRegisterId={() => {}}
      />,
      'Loading till',
    ],
    ['POS section', <PosSection key="ps" authFetch={authFetch} />, 'Loading'],
    [
      'Campaigns',
      <CampaignsSection
        key="c"
        authFetch={authFetch}
        tenantId="t"
        canEdit
        onOpenSmtp={() => {}}
      />,
      'New campaign',
    ],
    [
      'Calendars',
      <CalendarsSection
        key="ca"
        authFetch={authFetch}
        meId="m"
        role="admin"
        canEdit
      />,
      'Schedule',
    ],
    [
      'Communities',
      <CommunitiesSection key="co" authFetch={authFetch} canEdit />,
      'New community',
    ],
    [
      'Team chat',
      <TeamChatSection key="tc" authFetch={authFetch} meId="m" isAdmin />,
      'Direct messages',
    ],
    [
      'SMS & WhatsApp',
      <PhoneChannelsSection key="pc" authFetch={authFetch} canEdit canSeeSms />,
      'WhatsApp (Meta Cloud API)',
    ],
    ['Delivery: read', <DeliveryBadge key="d1" status="read" />, 'Read'],
    [
      'Facebook & Instagram',
      <MetaSection key="meta" authFetch={authFetch} canEdit canSeeLeads />,
      'Facebook &amp; Instagram',
    ],
    [
      'CRM',
      <CrmSection key="crm" authFetch={authFetch} canEdit meId="m" />,
      'Board',
    ],
    [
      'Workflows',
      <WorkflowsSection key="wf" authFetch={authFetch} canEdit />,
      'Workflows',
    ],
    [
      'Sites',
      <SitesSection key="sites" authFetch={authFetch} canEdit />,
      'Sites &amp; funnels',
    ],
    [
      'Ads Manager',
      <AdsSection
        key="ads"
        authFetch={authFetch}
        canEdit
        onOpenMeta={() => {}}
      />,
      'Ads Manager',
    ],
    [
      'Delivery: failed',
      <DeliveryBadge key="d2" status="failed" error="Number not valid" />,
      'Number not valid',
    ],
  ])('%s', (_name, el, text) => {
    expect(renderToString(el)).toContain(text);
  });
});
