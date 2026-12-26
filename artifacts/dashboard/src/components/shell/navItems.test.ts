import { describe, expect, it } from 'vitest';
import {
  NAV_GROUPS,
  findNavItem,
  isVisible,
  searchNav,
  visibleGroups,
} from './navItems';

const can = (f: string) => f !== 'billing';

describe('navigation', () => {
  it('lists every page once', () => {
    const keys = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.key));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('hides pages by permission, role and agency membership', () => {
    const groups = visibleGroups({ can });
    const keys = groups.flatMap((g) => g.items.map((i) => i.key));
    expect(keys).toContain('conversations');
    expect(keys).not.toContain('billing');
    expect(keys).not.toContain('superadmin');
    expect(keys).not.toContain('agency');
    expect(keys).not.toContain('audit');
    expect(isVisible(findNavItem('audit')!, { can, isAdmin: true })).toBe(true);
    expect(
      isVisible(findNavItem('superadmin')!, { can, isSuperAdmin: true }),
    ).toBe(true);
    expect(
      isVisible(findNavItem('agency')!, { can, isAgencyMember: true }),
    ).toBe(true);
    expect(groups.every((g) => g.items.length > 0)).toBe(true);
  });

  it('searches labels and keywords', () => {
    const groups = visibleGroups({ can: () => true });
    expect(searchNav(groups, 'payroll').map((i) => i.key)).toEqual(['hr']);
    expect(searchNav(groups, 'woocommerce orders').map((i) => i.key)).toEqual([
      'stores',
    ]);
    expect(searchNav(groups, '').length).toBe(
      groups.flatMap((g) => g.items).length,
    );
  });
});
